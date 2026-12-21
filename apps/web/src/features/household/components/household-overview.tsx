import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { HouseholdPresentation } from "../contracts";

export function HouseholdOverview({
  household,
}: {
  household: HouseholdPresentation;
}) {
  return (
    <Card>
      <CardHeader>
        <CardDescription>Sua casa</CardDescription>
        <CardTitle>{household.name}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="flex flex-wrap items-center gap-3 text-sm">
          <dt className="text-muted-foreground">Seu acesso</dt>
          <dd>
            <Badge
              variant={
                household.role === "administrator" ? "default" : "secondary"
              }
            >
              {household.role === "administrator" ? "Administrador" : "Membro"}
            </Badge>
          </dd>
        </dl>
      </CardContent>
    </Card>
  );
}
