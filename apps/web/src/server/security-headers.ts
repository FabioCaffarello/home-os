export function clerkFrontendApiOrigin(
  publishableKey: string | undefined,
): string | undefined {
  if (!publishableKey) return undefined;
  const match = /^pk_(?:test|live)_([A-Za-z0-9+/]+={0,2})$/.exec(
    publishableKey,
  );
  if (!match?.[1]) return undefined;

  try {
    const decoded = atob(match[1]).replace(/\$$/, "");
    const url = new URL(
      decoded.startsWith("https://") ? decoded : `https://${decoded}`,
    );
    if (
      url.protocol !== "https:" ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

export function createContentSecurityPolicy(
  publishableKey: string | undefined,
): string {
  const frontendApiOrigin = clerkFrontendApiOrigin(publishableKey);
  const scriptSources = [
    "'self'",
    frontendApiOrigin,
    "https://challenges.cloudflare.com",
    "https://*.protect.clerk.com",
  ].filter(Boolean);
  const connectionSources = [
    "'self'",
    frontendApiOrigin,
    "https://clerk-telemetry.com",
    "https://*.clerk-telemetry.com",
    "https://img.clerk.com",
    "https://*.protect.clerk.com:*",
  ].filter(Boolean);
  const fontSources = ["'self'", frontendApiOrigin].filter(Boolean);

  return [
    "default-src 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    `script-src ${scriptSources.join(" ")}`,
    `connect-src ${connectionSources.join(" ")}`,
    "img-src 'self' https://img.clerk.com data:",
    `font-src ${fontSources.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "worker-src 'self' blob:",
    "frame-src 'self' https://challenges.cloudflare.com https://*.protect.clerk.com",
    "form-action 'self'",
  ].join("; ");
}
