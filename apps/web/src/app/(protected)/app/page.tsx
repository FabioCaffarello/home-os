import { redirect } from "next/navigation";
import { OverviewContent } from "./overview-content";
import { loadMyHousehold } from "@/server/household/access";

export const dynamic = "force-dynamic";

export default async function ProtectedHomePage() {
  const result = await loadMyHousehold();
  if (result.status === "unauthenticated")
    redirect("/sign-in?redirect_url=%2Fapp");
  return <OverviewContent result={result} />;
}
