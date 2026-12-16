import { openDatabase } from "@home-os/database";
import { objectStorage } from "@home-os/object-storage";
import { sql } from "drizzle-orm";

/** Request-scoped Worker dependencies; callers own the lifecycle. */
export async function checkDependencies(
  hyperdrive: Hyperdrive,
  bucket: R2Bucket,
): Promise<void> {
  const storage = objectStorage(bucket);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      storage.head("__home_os_readiness_probe__"),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), 5000);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  const db = openDatabase(hyperdrive.connectionString);
  try {
    await db.db.execute(
      sql`select key, format_version from application_metadata limit 0`,
    );
    await db.db.execute(
      sql`select id, identity_subject, active from application_user limit 0`,
    );
  } finally {
    await db.close();
  }
}
