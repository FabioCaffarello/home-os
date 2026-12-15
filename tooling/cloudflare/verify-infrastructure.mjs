import { loadConfig, present, runtimeDatabaseHost } from "./config.mjs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

function requireHttpsOrigin(value, key) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${key} must be an HTTPS origin`);
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error(
      `${key} must be an HTTPS origin without credentials or path`,
    );
  return url;
}

function permissionFor(path) {
  if (path.startsWith("/hyperdrive/")) return "Hyperdrive Read (account scope)";
  if (path.startsWith("/r2/")) return "Workers R2 Storage Read (account scope)";
  if (path.startsWith("/access/apps"))
    return "Access: Apps and Policies Read (account scope)";
  if (path.startsWith("/access/service_tokens"))
    return "Access: Service Tokens Read (account scope)";
  if (path.startsWith("/workers/domains"))
    return "Workers Routes Read (account scope)";
  if (path === "/workers/scripts")
    return "Workers Scripts Read (account scope)";
  return "Workers Scripts Read (account scope)";
}

function selectorTypes(rules = []) {
  return rules.flatMap((rule) =>
    Object.keys(rule).filter(
      (key) => !["created_at", "updated_at", "id"].includes(key),
    ),
  );
}

function valuesUnder(value) {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(valuesUnder);
  if (value && typeof value === "object")
    return Object.values(value).flatMap(valuesUnder);
  return [];
}

function verifiedAccessPolicy(applications, origins, workerId) {
  const allDomains = applications.map((app) => {
    const raw = [
      app.domain,
      ...(app.self_hosted_domains ?? []),
      ...(app.destinations ?? []).flatMap((destination) =>
        destination.uri ? [destination.uri] : [],
      ),
    ].filter(Boolean);
    return {
      app,
      protectsWorker: (app.destinations ?? []).some(
        (destination) =>
          destination.type === "worker" && destination.worker_id === workerId,
      ),
      hosts: raw.map((domain) => {
        try {
          const parsed = new URL(
            domain.includes("://") ? domain : `https://${domain}`,
          );
          return parsed.pathname === "/" ? parsed.hostname.toLowerCase() : null;
        } catch {
          return null;
        }
      }),
    };
  });
  const checked = new Set();
  for (const origin of origins) {
    const hostname = new URL(origin).hostname.toLowerCase();
    const covering = allDomains.filter(
      (entry) => entry.protectsWorker || entry.hosts.includes(hostname),
    );
    if (!covering.length)
      throw new Error(
        "Cloudflare Access has no exact hostname or Worker-level application for a Worker origin",
      );
    for (const { app } of covering) {
      if (
        app.allowed_idps?.length !== 1 ||
        app.auto_redirect_to_identity !== true
      )
        throw new Error(
          "Cloudflare Access application must restrict sign-in to its single configured identity provider",
        );
      const policies = app.policies ?? [];
      if (!policies.length)
        throw new Error(
          "Cloudflare Access application has no attached policies",
        );
      if (policies.some((policy) => policy.decision === "bypass"))
        throw new Error(
          "Cloudflare Access contains a Bypass policy for a Worker origin",
        );
      if (
        policies.some(
          (policy) =>
            policy.decision === "allow" &&
            selectorTypes(policy.include ?? []).includes("everyone"),
        )
      )
        throw new Error("Cloudflare Access Allow policy includes Everyone");

      const humanAllow = policies.filter((policy) => {
        if (policy.decision !== "allow") return false;
        const includes = policy.include ?? [];
        const types = selectorTypes(includes);
        if (types.length !== 2 || types.some((type) => type !== "email"))
          return false;
        const emails = includes
          .filter((rule) => rule.email)
          .flatMap((rule) => valuesUnder(rule.email))
          .filter((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));
        return (
          emails.length === 2 &&
          new Set(emails.map((email) => email.toLowerCase())).size === 2
        );
      });
      if (!humanAllow.length)
        throw new Error(
          "Cloudflare Access lacks an Allow policy for exactly two email identities",
        );

      const servicePolicies = policies.filter(
        (policy) =>
          policy.decision === "non_identity" &&
          policy.name === "home-os-cd-smoke",
      );
      if (servicePolicies.length !== 1)
        throw new Error(
          "Cloudflare Access requires one Service Auth policy for the CD smoke token",
        );
      const servicePolicy = servicePolicies[0];
      const serviceTypes = selectorTypes(servicePolicy.include ?? []);
      const serviceIds = (servicePolicy.include ?? [])
        .filter((rule) => rule.service_token)
        .flatMap((rule) => valuesUnder(rule.service_token));
      if (
        serviceTypes.length !== 1 ||
        serviceTypes[0] !== "service_token" ||
        serviceIds.length !== 1 ||
        typeof serviceIds[0] !== "string" ||
        !serviceIds[0] ||
        (servicePolicy.exclude ?? []).length > 0
      )
        throw new Error(
          "Cloudflare Access Service Auth is not exclusive to the home-os-cd-smoke token selector",
        );
      checked.add(app.id);
    }
  }
  return {
    applications: checked.size,
    identityProvider: "single-provider-restricted",
    humanAllowIdentities: 2,
    smokeToken: "policy-associated",
  };
}

export async function verifyCloudflareResources(config, fetchImpl = fetch) {
  const required = [
    "CLOUDFLARE_ACCOUNT_ID",
    "CLOUDFLARE_INFRA_READ_TOKEN",
    "CLOUDFLARE_HYPERDRIVE_ID",
    "CLOUDFLARE_R2_BUCKET_NAME",
    "HOME_OS_PUBLIC_URL",
    "HOME_OS_WORKERS_DEV_URL",
  ];
  const missing = required.filter((key) => !present(config[key]));
  if (missing.length)
    throw new Error(
      `Infrastructure verification missing: ${missing.join(", ")}`,
    );
  if (
    !/^[a-f0-9]{32}$/i.test(config.CLOUDFLARE_ACCOUNT_ID) ||
    !/^[a-f0-9]{32}$/i.test(config.CLOUDFLARE_HYPERDRIVE_ID)
  )
    throw new Error("Cloudflare resource identifiers are invalid");
  if (config.CLOUDFLARE_R2_BUCKET_NAME !== "home-os-documents-prod")
    throw new Error("R2 target does not match the approved production bucket");

  const base = `https://api.cloudflare.com/client/v4/accounts/${config.CLOUDFLARE_ACCOUNT_ID}`;
  const read = async (path) => {
    const response = await fetchImpl(`${base}${path}`, {
      headers: {
        Authorization: `Bearer ${config.CLOUDFLARE_INFRA_READ_TOKEN}`,
      },
      signal: AbortSignal.timeout(10000),
    });
    let body;
    try {
      body = await response.json();
    } catch {
      throw new Error(
        `Cloudflare GET ${path} inspection failed (HTTP ${response.status}); requires ${permissionFor(path)}`,
      );
    }
    if (!response.ok || body?.success !== true)
      throw new Error(
        `Cloudflare GET ${path} inspection denied or failed (HTTP ${response.status}); requires ${permissionFor(path)}`,
      );
    return body.result;
  };
  const [
    hyperdrive,
    bucket,
    managedDomain,
    customDomains,
    subdomain,
    workerSubdomain,
    workerDomains,
    workerScripts,
    accessApplications,
  ] = await Promise.all([
    read(`/hyperdrive/configs/${config.CLOUDFLARE_HYPERDRIVE_ID}`),
    read(`/r2/buckets/${config.CLOUDFLARE_R2_BUCKET_NAME}`),
    read(`/r2/buckets/${config.CLOUDFLARE_R2_BUCKET_NAME}/domains/managed`),
    read(`/r2/buckets/${config.CLOUDFLARE_R2_BUCKET_NAME}/domains/custom`),
    read("/workers/subdomain"),
    read("/workers/scripts/home-os/subdomain"),
    listHomeOsWorkerDomains(config, fetchImpl),
    read("/workers/scripts"),
    read("/access/apps?per_page=1000&page=1"),
  ]);
  const origin = hyperdrive?.origin ?? {};
  const tlsMode = hyperdrive?.mtls?.sslmode ?? "require";
  const expectedNeonHost = runtimeDatabaseHost(config);
  const caching = hyperdrive?.caching ?? {};
  if (origin.user !== "home_os_runtime")
    throw new Error(
      "Hyperdrive origin role mismatch: expected home_os_runtime",
    );
  if (
    !expectedNeonHost ||
    String(origin.host ?? "").toLowerCase() !== expectedNeonHost
  )
    throw new Error(
      "Hyperdrive origin host does not match the configured direct Neon endpoint",
    );
  const cacheDisabled =
    caching.disabled === true ||
    (caching.max_age === 0 && caching.stale_while_revalidate === 0);
  const custom = Array.isArray(customDomains?.domains)
    ? customDomains.domains
    : customDomains;
  const expectedWorkersDevUrl = `https://home-os.${subdomain?.subdomain}.workers.dev`;
  const homeOsWorkers = Array.isArray(workerScripts)
    ? workerScripts.filter((worker) => worker.id === "home-os")
    : [];
  if (homeOsWorkers.length !== 1 || !homeOsWorkers[0].tag)
    throw new Error("Could not verify the exact Home OS Worker identity");
  if (
    hyperdrive?.id !== config.CLOUDFLARE_HYPERDRIVE_ID ||
    hyperdrive?.name !== "home-os-prod" ||
    !["postgres", "postgresql"].includes(origin.scheme) ||
    !String(origin.host ?? "").endsWith(".neon.tech") ||
    /(?:^|[-.])pooler(?:[.-]|$)/i.test(origin.host) ||
    Number(origin.port) !== 5432 ||
    origin.database !== "neondb" ||
    origin.user !== "home_os_runtime" ||
    !["require", "verify-ca", "verify-full"].includes(tlsMode) ||
    !cacheDisabled ||
    !present(subdomain?.subdomain) ||
    workerSubdomain?.enabled !== true
  )
    throw new Error(
      "Hyperdrive does not match the approved direct Neon runtime contract",
    );
  if (
    bucket?.name !== "home-os-documents-prod" ||
    !bucket.location ||
    !/^standard$/i.test(bucket.storage_class ?? "") ||
    managedDomain?.enabled !== false ||
    !Array.isArray(custom) ||
    custom.length !== 0
  )
    throw new Error("R2 bucket is not verified private with no public domain");
  const publicUrl = requireHttpsOrigin(
    config.HOME_OS_PUBLIC_URL,
    "HOME_OS_PUBLIC_URL",
  );
  const workersDevUrl = requireHttpsOrigin(
    config.HOME_OS_WORKERS_DEV_URL,
    "HOME_OS_WORKERS_DEV_URL",
  );
  if (
    workersDevUrl.origin !== expectedWorkersDevUrl ||
    !workersDevUrl.hostname.endsWith(".workers.dev")
  )
    throw new Error(
      "Configured workers.dev URL does not match the account and Worker identity",
    );
  const publicHost = publicUrl.hostname;
  const workersDevHost = workersDevUrl.hostname;
  const activeDomains = workerDomains.filter(
    (domain) => domain.enabled === true,
  );
  if (
    publicHost !== workersDevHost &&
    !activeDomains.some((domain) => domain.hostname === publicHost)
  )
    throw new Error(
      "Configured public URL is not attached to the Home OS Worker",
    );
  if (workerDomains.some((domain) => domain.previews_enabled === true))
    throw new Error(
      "A Home OS custom domain still allows Worker preview routing",
    );
  const accessOrigins = [
    ...new Set([
      publicUrl.origin,
      workersDevUrl.origin,
      ...activeDomains.map((domain) => `https://${domain.hostname}`),
    ]),
  ];
  const access = verifiedAccessPolicy(
    accessApplications,
    accessOrigins,
    homeOsWorkers[0].tag,
  );
  return {
    hyperdrive: "verified",
    hyperdriveTls: tlsMode,
    hyperdriveCache: "disabled",
    r2Bucket: "verified",
    r2PublicDevelopmentUrl: "disabled",
    r2CustomDomains: 0,
    workersDevUrl: "verified",
    workerCustomDomains: workerDomains.length,
    accessPolicy: "verified",
    access,
    accessOrigins,
  };
}

export async function listHomeOsWorkerDomains(config, fetchImpl = fetch) {
  const base = `https://api.cloudflare.com/client/v4/accounts/${config.CLOUDFLARE_ACCOUNT_ID}`;
  const domains = [];
  let page = 1;
  let totalPages = 1;
  while (page <= totalPages) {
    const url = new URL(`${base}/workers/domains`);
    url.searchParams.set("service", "home-os");
    url.searchParams.set("per_page", "100");
    url.searchParams.set("page", String(page));
    const response = await fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${config.CLOUDFLARE_INFRA_READ_TOKEN}`,
      },
      signal: AbortSignal.timeout(10000),
    });
    let body;
    try {
      body = await response.json();
    } catch {
      throw new Error(
        `Cloudflare GET /workers/domains?service=home-os Worker domain inspection failed (HTTP ${response.status})`,
      );
    }
    if (!response.ok || body?.success !== true || !Array.isArray(body.result))
      throw new Error(
        `Cloudflare GET /workers/domains?service=home-os Worker domain inspection denied or failed (HTTP ${response.status})`,
      );
    if (
      body.result.some(
        (domain) => domain.service !== "home-os" || !domain.hostname,
      )
    )
      throw new Error(
        "Cloudflare returned a domain outside the exact Home OS Worker filter",
      );
    domains.push(...body.result);
    totalPages = Number(body.result_info?.total_pages ?? 1);
    if (!Number.isInteger(totalPages) || totalPages < 0 || totalPages > 100)
      throw new Error("Cloudflare Worker domain pagination is invalid");
    page += 1;
  }
  return domains;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  try {
    const config = loadConfig("envs/.env.prod", {
      allowMissing: true,
      overlayEnvironment: true,
    });
    const result = await verifyCloudflareResources(config);
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(
      error instanceof Error
        ? error.message
        : "Cloudflare resource verification failed",
    );
    process.exitCode = 1;
  }
}
