/** Production migrations remain blocked pending target verification and authorization. */
export function isAllowedLocalMigrationTarget(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "postgres:" || url.protocol === "postgresql:") &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost") &&
      url.port === "55432" &&
      url.username === "home_os_local" &&
      /^\/(?:home_os_local|home_os_f0_test|home_os_migration_[a-f0-9]{32})$/.test(
        url.pathname,
      ) &&
      url.search === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}
