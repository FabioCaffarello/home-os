import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, present } from "./config.mjs";
import { verifyCloudflareResources } from "./verify-infrastructure.mjs";

const timeout = 10000;
const revisionPollDefaults = { attempts: 12, delayMs: 5000 };

export function deployedSmokeFailureStage(error) {
  const message = error instanceof Error ? error.message : "";
  const failures = new Map([
    ["Landing page smoke check failed", "landing-page"],
    ["Liveness smoke check failed", "liveness"],
    ["Application metadata smoke check failed", "metadata"],
    [
      "Deployed revision does not match the validated revision",
      "revision-marker",
    ],
    ["Application readiness smoke check failed", "readiness"],
    ["Application identity smoke check failed", "application-identity"],
    ["Configured Clerk sign-in smoke check failed", "clerk-sign-in"],
    ["workers.dev ingress smoke check failed", "workers-dev-ingress"],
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

function originUrl(value) {
  if (!present(value))
    throw new Error("Public smoke origin configuration is incomplete");
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error("Smoke origin must be HTTPS without credentials or path");
  return url.origin;
}

function serviceTokenHeaders(serviceToken) {
  const clientId = serviceToken?.clientId?.trim() ?? "";
  const clientSecret = serviceToken?.clientSecret?.trim() ?? "";
  if (!clientId && !clientSecret) return undefined;
  if (!clientId || !clientSecret)
    throw new Error(
      "Cloudflare Access service-token configuration is incomplete",
    );
  return {
    "CF-Access-Client-Id": clientId,
    "CF-Access-Client-Secret": clientSecret,
  };
}

async function request(url, fetchImpl, headers) {
  return fetchImpl(url, {
    method: "GET",
    redirect: "manual",
    ...(headers ? { headers } : {}),
    signal: AbortSignal.timeout(timeout),
  });
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function verifyRevision({
  origin,
  revision,
  fetchImpl,
  headers,
  attempts,
  delayMs,
  sleepImpl,
}) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const meta = await request(
      new URL("/api/meta", origin),
      fetchImpl,
      headers,
    );
    if (!meta.ok) throw new Error("Application metadata smoke check failed");
    const metadata = await meta.json();
    if (metadata.revision === revision) return;
    if (attempt + 1 < attempts) await sleepImpl(delayMs);
  }
  throw new Error("Deployed revision does not match the validated revision");
}

export async function verifyPublicLanding({
  publicUrl,
  accessServiceToken,
  fetchImpl = fetch,
}) {
  const origin = originUrl(publicUrl);
  const headers = serviceTokenHeaders(accessServiceToken);
  const landing = await request(new URL("/", origin), fetchImpl, headers);
  if (
    !landing.ok ||
    !landing.headers.get("content-type")?.includes("text/html")
  )
    throw new Error("Landing page smoke check failed");
  return { publicOrigin: origin, landing: "public" };
}

export async function verifyDeployedApplication({
  publicUrl,
  workersDevUrl,
  revision,
  accessServiceToken,
  fetchImpl = fetch,
  revisionPoll = {},
}) {
  const origin = originUrl(publicUrl);
  const workersDevOrigin = originUrl(workersDevUrl);
  const headers = serviceTokenHeaders(accessServiceToken);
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
  const sleepImpl = poll.sleepImpl ?? wait;
  if (typeof sleepImpl !== "function")
    throw new Error("Revision smoke retry policy is invalid");
  const landing = await request(new URL("/", origin), fetchImpl, headers);
  if (
    !landing.ok ||
    !landing.headers.get("content-type")?.includes("text/html")
  )
    throw new Error("Landing page smoke check failed");

  const live = await request(
    new URL("/api/health/live", origin),
    fetchImpl,
    headers,
  );
  if (!live.ok || (await live.json()).status !== "healthy")
    throw new Error("Liveness smoke check failed");

  await verifyRevision({
    origin,
    revision,
    fetchImpl,
    headers,
    ...poll,
    sleepImpl,
  });

  const ready = await request(
    new URL("/api/health/ready", origin),
    fetchImpl,
    headers,
  );
  if (!ready.ok || (await ready.json()).status !== "healthy")
    throw new Error("Application readiness smoke check failed");

  const session = await request(
    new URL("/api/app/session", origin),
    fetchImpl,
    headers,
  );
  if (
    session.status !== 401 ||
    session.headers.get("cache-control") !== "no-store"
  )
    throw new Error("Application identity smoke check failed");

  const signIn = await request(new URL("/sign-in", origin), fetchImpl, headers);
  const signInPolicy = signIn.headers.get("content-security-policy") ?? "";
  const signInHtml = await signIn.text();
  if (
    !signIn.ok ||
    !signIn.headers.get("content-type")?.includes("text/html") ||
    !signInPolicy.includes("strict-dynamic") ||
    !/script-src[^;]*'nonce-[^']+'/.test(signInPolicy) ||
    signInHtml.includes("Login indisponível")
  )
    throw new Error("Configured Clerk sign-in smoke check failed");

  const workersDev = await request(
    new URL("/api/meta", workersDevOrigin),
    fetchImpl,
  );
  if (workersDev.status !== 404)
    throw new Error("workers.dev ingress smoke check failed");
  return {
    revision,
    liveness: "healthy",
    readiness: "healthy",
    applicationIdentity: "anonymous-denied",
    clerkSignIn: "configured-with-nonce-csp",
    publicLanding: "verified",
    workersDevIngress: "disabled",
  };
}

async function runtimeConfig() {
  const config = loadConfig("envs/.env.prod", {
    allowMissing: true,
    overlayEnvironment: true,
  });
  await verifyCloudflareResources(config);
  return {
    publicUrl: config.HOME_OS_PUBLIC_URL,
    workersDevUrl: config.HOME_OS_WORKERS_DEV_URL,
    revision: process.env.GITHUB_SHA,
    accessServiceToken: {
      clientId: process.env.CLOUDFLARE_ACCESS_SERVICE_CLIENT_ID,
      clientSecret: process.env.CLOUDFLARE_ACCESS_SERVICE_CLIENT_SECRET,
    },
  };
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  try {
    const config = await runtimeConfig();
    const result =
      process.argv[2] === "predeploy"
        ? await verifyPublicLanding(config)
        : process.argv[2] === "postdeploy"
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
