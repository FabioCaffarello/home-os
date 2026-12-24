export const projectId = "dark-salad-15060996";
export const orgId = "org-cool-pine-50159705";
export function validateConnectionTarget(value) {
  try {
    const url = new URL(value);
    return (
      ["postgres:", "postgresql:"].includes(url.protocol) &&
      url.hostname.endsWith(".neon.tech") &&
      !url.hostname.includes("-pooler") &&
      url.pathname === "/neondb" &&
      url.username === "neondb_owner" &&
      (url.port === "" || url.port === "5432") &&
      url.hash === "" &&
      [...url.searchParams.keys()].every((key) =>
        ["sslmode", "channel_binding"].includes(key),
      ) &&
      url.searchParams.getAll("sslmode").length === 1 &&
      url.searchParams.getAll("channel_binding").length <= 1 &&
      url.searchParams.get("sslmode") === "verify-full"
    );
  } catch {
    return false;
  }
}

export function validateMigratorConnectionTarget(value) {
  try {
    const url = new URL(value);
    return (
      ["postgres:", "postgresql:"].includes(url.protocol) &&
      url.hostname.endsWith(".neon.tech") &&
      !url.hostname.includes("-pooler") &&
      url.pathname === "/neondb" &&
      url.username === "home_os_migrator" &&
      (url.port === "" || url.port === "5432") &&
      url.hash === "" &&
      [...url.searchParams.keys()].every((key) =>
        ["sslmode", "channel_binding"].includes(key),
      ) &&
      url.searchParams.getAll("sslmode").length === 1 &&
      url.searchParams.get("sslmode") === "verify-full"
    );
  } catch {
    return false;
  }
}
