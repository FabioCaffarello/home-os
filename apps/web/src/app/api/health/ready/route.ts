import { sql } from "drizzle-orm";
import { openDatabase } from "@home-os/database";
import { getCloudflareContext } from "@opennextjs/cloudflare";

export const dynamic = "force-dynamic";
type RuntimeContext = { env: object };
type RuntimeContextProvider = () => RuntimeContext;

export async function createReadinessResponse(
  getContext: RuntimeContextProvider = () =>
    getCloudflareContext() as RuntimeContext,
  createDatabase: typeof openDatabase = openDatabase,
): Promise<Response> {
  let database: ReturnType<typeof openDatabase> | undefined;
  try {
    const { env } = getContext();
    const binding = (
      env as unknown as { HYPERDRIVE?: { connectionString?: string } }
    ).HYPERDRIVE;
    if (!binding?.connectionString) throw new Error("Database unavailable");
    const connectedDatabase = createDatabase(binding.connectionString);
    database = connectedDatabase;
    await connectedDatabase.db.execute(sql`select 1`);
    await connectedDatabase.close();
    return Response.json(
      { status: "healthy" },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    if (database) await database.close().catch(() => undefined);
    return Response.json(
      { status: "unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export function GET(): Promise<Response> {
  return createReadinessResponse();
}
