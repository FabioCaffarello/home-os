import { getReadinessResponse } from "@/server/health/readiness";

export const dynamic = "force-dynamic";

export function GET(): Promise<Response> {
  return getReadinessResponse();
}
