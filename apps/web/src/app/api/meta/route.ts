import { createMetadataResponse } from "@/server/runtime/metadata-response";

export const dynamic = "force-dynamic";

export function GET(): Response {
  return createMetadataResponse();
}
