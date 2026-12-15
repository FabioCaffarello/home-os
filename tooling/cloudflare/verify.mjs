import { loadConfig, present } from "./config.mjs";
try {
  const c = loadConfig("envs/.env.prod", {
    allowMissing: true,
    overlayEnvironment: true,
  });
  if (
    !present(c.CLOUDFLARE_ACCOUNT_ID) ||
    !/^[a-f0-9]{32}$/i.test(c.CLOUDFLARE_ACCOUNT_ID) ||
    !present(c.CLOUDFLARE_API_TOKEN)
  )
    throw new Error("Account ID or API token missing or invalid");
  if (c.CLOUDFLARE_WORKER_NAME && c.CLOUDFLARE_WORKER_NAME !== "home-os")
    throw new Error("Unexpected Worker name");
  const request = async (path) => {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${c.CLOUDFLARE_ACCOUNT_ID}${path}`,
      {
        headers: { Authorization: `Bearer ${c.CLOUDFLARE_API_TOKEN}` },
        signal: AbortSignal.timeout(10000),
      },
    );
    let body;
    try {
      body = await response.json();
    } catch {
      throw new Error(
        `Cloudflare returned non-JSON response (HTTP ${response.status})`,
      );
    }
    if (!response.ok || body.success !== true)
      throw new Error(
        `Cloudflare request denied or failed (HTTP ${response.status})`,
      );
    return body.result;
  };
  const token = await request("/tokens/verify");
  if (token?.status !== "active") throw new Error("Token not active");
  console.log(
    "Account configuration: PRESENT\nAPI token: ACTIVE\nAuthentication: VERIFIED",
  );
  try {
    await request("/workers/scripts/home-os/settings");
    console.log("Worker home-os: VERIFIED");
  } catch {
    console.log(
      "Worker home-os: NOT VERIFIED (read permission unavailable or request failed)",
    );
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Verification failed");
  process.exitCode = 1;
}
