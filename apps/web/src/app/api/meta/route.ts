import { getCloudflareContext } from "@opennextjs/cloudflare";

export const dynamic = "force-dynamic";
type RuntimeContext = { env: object };
type RuntimeContextProvider = () => RuntimeContext;

export function createMetadataResponse(
  getContext: RuntimeContextProvider = () =>
    getCloudflareContext() as RuntimeContext,
): Response {
  const { env } = getContext();
  const revision = (env as unknown as { HOME_OS_BUILD_REVISION?: unknown })
    .HOME_OS_BUILD_REVISION;
  if (
    typeof revision !== "string" ||
    !(revision === "local" || /^[a-f0-9]{40}$/i.test(revision))
  ) {
    return Response.json(
      { status: "unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  return Response.json(
    { revision: revision.toLowerCase() },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export function GET(): Response {
  return createMetadataResponse();
}
