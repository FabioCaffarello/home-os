import { openDatabase } from "@home-os/database";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { sql } from "drizzle-orm";

type RuntimeContext = { env: object };
type RuntimeContextProvider = () => RuntimeContext;

export async function createReadinessResponse(
  getContext: RuntimeContextProvider = () =>
    getCloudflareContext() as RuntimeContext,
  createDatabase: typeof openDatabase = openDatabase,
): Promise<Response> {
  let database: ReturnType<typeof openDatabase> | undefined;
  let closeAttempted = false;
  try {
    const { env } = getContext();
    const binding = (
      env as unknown as { HYPERDRIVE?: { connectionString?: string } }
    ).HYPERDRIVE;
    if (!binding?.connectionString) throw new Error("Database unavailable");
    const connectedDatabase = createDatabase(binding.connectionString);
    database = connectedDatabase;
    await connectedDatabase.db.execute(sql`select 1`);
    closeAttempted = true;
    await connectedDatabase.close();
    return Response.json(
      { status: "healthy" },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    if (database && !closeAttempted) {
      closeAttempted = true;
      await database.close().catch(() => undefined);
    }
    return Response.json(
      { status: "unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export function getReadinessResponse(): Promise<Response> {
  return createReadinessResponse();
}
