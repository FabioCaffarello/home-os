/** Resolve only a valid HTTPS origin encoded in a Clerk publishable key. */
export function clerkFrontendOrigin(
  key: string | undefined,
): string | undefined {
  const encoded = /^pk_(?:test|live)_([A-Za-z0-9+/]+={0,2})$/.exec(
    key ?? "",
  )?.[1];
  if (!encoded) return undefined;
  try {
    const value = Buffer.from(encoded, "base64")
      .toString("utf8")
      .replace(/\$$/, "");
    const url = new URL(
      value.startsWith("https://") ? value : `https://${value}`,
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
