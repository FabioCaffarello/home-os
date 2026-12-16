import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, present } from "./config.mjs";
import { verifyCloudflareResources } from "./verify-infrastructure.mjs";

const timeout = 10000;
const revisionPollDefaults = { attempts: 12, delayMs: 5000 };

export function deployedSmokeFailureStage(error) {
  const message = error instanceof Error ? error.message : "";
  const failures = new Map([
    [
      "Unauthenticated request was not blocked by Cloudflare Access",
      "access-anonymous-boundary",
    ],
    [
      "Authenticated request was blocked, redirected, unavailable, or returned an Access login page",
      "access-service-auth",
    ],
    ["Landing page smoke check failed", "landing-page"],
    ["Liveness smoke check failed", "liveness"],
    ["Application metadata smoke check failed", "metadata"],
    [
      "Deployed revision does not match the validated revision",
      "revision-marker",
    ],
    ["Application readiness smoke check failed", "readiness"],
    ["Application identity smoke check failed", "application-identity"],
  ]);
  if (failures.has(message)) return failures.get(message);
  if (
    error?.name === "TimeoutError" ||
    error?.name === "AbortError" ||
    message === "fetch failed"
  )
    return "transport";
  return "unclassified";
}

async function request(url, fetchImpl, token) {
  const headers = token
    ? {
        "CF-Access-Client-Id": token.clientId,
        "CF-Access-Client-Secret": token.clientSecret,
      }
    : undefined;
  return fetchImpl(url, {
    method: "GET",
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(timeout),
  });
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function verifyRevision({
  origin,
  clientId,
  clientSecret,
  revision,
  fetchImpl,
  attempts,
  delayMs,
  sleepImpl,
}) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const meta = await request(new URL("/api/meta", origin), fetchImpl, {
      clientId,
      clientSecret,
    });
    if (!meta.ok) throw new Error("Application metadata smoke check failed");
    const metadata = await meta.json();
    if (metadata.revision === revision) return;
    if (attempt + 1 < attempts) await sleepImpl(delayMs);
  }
  throw new Error("Deployed revision does not match the validated revision");
}

async function responsePrefix(response, limit = 32_768) {
  const reader = response.clone().body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (bytes < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      const part = value.subarray(0, limit - bytes);
      bytes += part.byteLength;
      text += decoder.decode(part, { stream: bytes < limit });
      if (part.byteLength !== value.byteLength) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return text.toLowerCase();
}

async function isAccessLoginPage(response) {
  if (!response.headers.get("content-type")?.includes("text/html"))
    return false;
  const body = await responsePrefix(response);
  return (
    /<title>[^<]*cloudflare access/i.test(body) ||
    body.includes("cloudflare access login") ||
    body.includes("/cdn-cgi/access/") ||
    body.includes("cloudflareaccess.com")
  );
}

async function accessDenied(response, requestUrl) {
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get("location") ?? "";
    try {
      const redirect = new URL(location, requestUrl);
      return (
        redirect.hostname.endsWith("cloudflareaccess.com") ||
        redirect.pathname.startsWith("/cdn-cgi/access/login")
      );
    } catch {
      return false;
    }
  }
  if ([401, 403].includes(response.status))
    return (
      (await isAccessLoginPage(response)) ||
      (await responsePrefix(response)).includes("cloudflare access")
    );
  return false;
}

async function isAccessChallenge(response, requestUrl) {
  return accessDenied(response, requestUrl);
}

export async function verifyAccessBoundary({
  publicUrl,
  workersDevUrl,
  clientId,
  clientSecret,
  additionalOrigins = [],
  fetchImpl = fetch,
}) {
  if (![publicUrl, workersDevUrl, clientId, clientSecret].every(present))
    throw new Error("Access smoke test configuration is incomplete");
  const paths = [
    "/",
    "/api/meta",
    "/api/health/live",
    "/api/health/ready",
    "/__home_os_access_boundary_probe__",
  ];
  const origins = [
    ...new Set([publicUrl, workersDevUrl, ...additionalOrigins]),
  ];
  for (const origin of origins) {
    const url = new URL(origin);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      throw new Error(
        "Access origin must be HTTPS without credentials or path",
      );
  }
  for (const origin of origins) {
    for (const path of paths) {
      const target = new URL(path, origin);
      const anonymous = await request(target, fetchImpl);
      if (!(await accessDenied(anonymous, target)))
        throw new Error(
          "Unauthenticated request was not blocked by Cloudflare Access",
        );
      const authenticated = await request(target, fetchImpl, {
        clientId,
        clientSecret,
      });
      if (
        (await isAccessChallenge(authenticated, target)) ||
        [401, 403].includes(authenticated.status) ||
        authenticated.status < 200 ||
        (authenticated.status >= 300 && authenticated.status < 400) ||
        authenticated.status >= 500 ||
        (await isAccessLoginPage(authenticated))
      )
        throw new Error(
          "Authenticated request was blocked, redirected, unavailable, or returned an Access login page",
        );
    }
  }
  return {
    publicOriginProtected: true,
    workersDevOriginProtected: true,
    customOriginsProtected: origins.filter(
      (origin) => ![publicUrl, workersDevUrl].includes(origin),
    ).length,
    serviceTokenAccepted: true,
  };
}

export async function verifyDeployedApplication({
  publicUrl,
  workersDevUrl,
  clientId,
  clientSecret,
  additionalOrigins = [],
  revision,
  fetchImpl = fetch,
  revisionPoll = {},
}) {
  await verifyAccessBoundary({
    publicUrl,
    workersDevUrl,
    clientId,
    clientSecret,
    additionalOrigins,
    fetchImpl,
  });
  const origins = [
    ...new Set([publicUrl, workersDevUrl, ...additionalOrigins]),
  ];
  const poll = { ...revisionPollDefaults, ...revisionPoll };
  if (
    !Number.isInteger(poll.attempts) ||
    poll.attempts < 1 ||
    poll.attempts > 60 ||
    !Number.isFinite(poll.delayMs) ||
    poll.delayMs < 0 ||
    poll.delayMs > 10000
  )
    throw new Error("Revision smoke retry policy is invalid");
  const sleepImpl = revisionPoll.sleepImpl ?? wait;
  if (typeof sleepImpl !== "function")
    throw new Error("Revision smoke retry policy is invalid");
  for (const origin of origins) {
    const landing = await request(new URL("/", origin), fetchImpl, {
      clientId,
      clientSecret,
    });
    if (
      !landing.ok ||
      !landing.headers.get("content-type")?.includes("text/html")
    )
      throw new Error("Landing page smoke check failed");
    const live = await request(new URL("/api/health/live", origin), fetchImpl, {
      clientId,
      clientSecret,
    });
    if (!live.ok || (await live.json()).status !== "healthy")
      throw new Error("Liveness smoke check failed");
    await verifyRevision({
      origin,
      clientId,
      clientSecret,
      revision,
      fetchImpl,
      ...poll,
      sleepImpl,
    });
    const ready = await request(
      new URL("/api/health/ready", origin),
      fetchImpl,
      { clientId, clientSecret },
    );
    if (!ready.ok || (await ready.json()).status !== "healthy")
      throw new Error("Application readiness smoke check failed");
    const unauthenticatedSession = await request(
      new URL("/api/app/session", origin),
      fetchImpl,
      { clientId, clientSecret },
    );
    if (unauthenticatedSession.status !== 401)
      throw new Error("Application identity smoke check failed");
  }
  return {
    revision,
    liveness: "healthy",
    readiness: "healthy",
    applicationIdentity: "configured",
    access: "verified",
  };
}

async function runtimeConfig() {
  const config = loadConfig("envs/.env.prod", {
    allowMissing: true,
    overlayEnvironment: true,
  });
  const infrastructure = await verifyCloudflareResources(config);
  return {
    publicUrl: config.HOME_OS_PUBLIC_URL,
    workersDevUrl: config.HOME_OS_WORKERS_DEV_URL,
    clientId: config.CF_ACCESS_CLIENT_ID,
    clientSecret: config.CF_ACCESS_CLIENT_SECRET,
    additionalOrigins: infrastructure.accessOrigins,
    revision: process.env.GITHUB_SHA,
  };
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  const mode = process.argv[2];
  try {
    const config = await runtimeConfig();
    const result =
      mode === "predeploy"
        ? await verifyAccessBoundary(config)
        : mode === "postdeploy"
          ? await verifyDeployedApplication(config)
          : (() => {
              throw new Error("Usage: smoke.mjs predeploy|postdeploy");
            })();
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Smoke check failed",
    );
    process.exitCode = 1;
  }
}
