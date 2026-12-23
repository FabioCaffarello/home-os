import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { HouseholdDirectoryPresentation } from "../contracts";
import type { HouseholdMemberRoleActions } from "../contracts";
import { HouseholdMemberRoleControl } from "./household-member-role-control";
import { RemoveHouseholdMemberControl } from "./remove-household-member-control";
import { LeaveHouseholdControl } from "./leave-household-control";

function pageHref(page: number): string {
  return page === 1 ? "/app/household" : `/app/household?membersPage=${page}`;
}

export function HouseholdMemberList({
  directory,
  roleActions,
  leaveAction,
}: {
  directory: HouseholdDirectoryPresentation;
  roleActions?: HouseholdMemberRoleActions | undefined;
  leaveAction?: HouseholdMemberRoleActions[number]["promote"] | undefined;
}) {
  let administratorPosition = 0;
  let memberPosition = 0;

  return (
    <section
      aria-labelledby="household-participants-title"
      className="mt-8 border-t border-border pt-6"
    >
      <h2 className="text-lg font-semibold" id="household-participants-title">
        Participantes
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Pessoas com acesso ativo a esta casa
        {directory.household.role === "administrator"
          ? "; contas inativas também aparecem para revisão administrativa."
          : "."}
      </p>

      {directory.profiles === "unavailable" ? (
        <div className="mt-4" role="status">
          <p className="text-sm text-muted-foreground">
            Os nomes não estão disponíveis agora. Os acessos continuam ativos.
          </p>
          <Link
            className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            href={pageHref(directory.page)}
          >
            Tentar novamente
          </Link>
        </div>
      ) : directory.profiles === "partial" ? (
        <p className="mt-4 text-sm text-muted-foreground" role="status">
          Alguns nomes não estão disponíveis no momento.
        </p>
      ) : null}

      {directory.participants.length > 0 ? (
        <ul className="mt-4 divide-y divide-border rounded-lg border border-border px-4">
          {directory.participants.map((participant, index) => {
            const actions = roleActions?.[index];
            const rolePosition =
              participant.role === "administrator"
                ? administratorPosition++
                : memberPosition++;
            return (
              <li
                className="flex min-w-0 flex-col gap-3 py-4 sm:flex-row sm:items-center"
                key={`${participant.role}-${rolePosition}`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  {participant.initials ? (
                    <span
                      aria-hidden="true"
                      className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary text-sm font-semibold text-secondary-foreground"
                    >
                      {participant.initials}
                    </span>
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <p className="[overflow-wrap:anywhere] font-medium">
                      {participant.displayName}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {participant.role === "administrator"
                        ? "Administradora"
                        : "Membro"}
                    </p>
                  </div>
                  {participant.isCurrentUser ? (
                    <Badge className="shrink-0" variant="secondary">
                      Você
                    </Badge>
                  ) : null}
                  {!participant.active ? (
                    <Badge className="shrink-0" variant="secondary">
                      Conta inativa
                    </Badge>
                  ) : null}
                </div>
                {actions?.promote && actions.demote ? (
                  <div className="flex shrink-0 items-center gap-1 self-end sm:ml-auto sm:self-auto">
                    <HouseholdMemberRoleControl
                      currentRole={participant.role}
                      demoteAction={actions.demote}
                      displayName={participant.displayName}
                      promoteAction={actions.promote}
                    />
                    {actions.remove ? (
                      <RemoveHouseholdMemberControl
                        action={actions.remove}
                        displayName={participant.displayName}
                      />
                    ) : null}
                  </div>
                ) : actions?.remove ? (
                  <div className="self-end sm:ml-auto sm:self-auto">
                    <RemoveHouseholdMemberControl
                      action={actions.remove}
                      displayName={participant.displayName}
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">
          Não há participantes nesta página.
        </p>
      )}

      {leaveAction ? <LeaveHouseholdControl action={leaveAction} /> : null}

      {directory.page > 1 || directory.hasMore ? (
        <nav
          aria-label="Paginação de participantes"
          className="mt-4 flex flex-wrap items-center gap-3"
        >
          <span className="mr-auto text-sm text-muted-foreground">
            Página {directory.page}
          </span>
          {directory.page > 1 ? (
            <Button asChild className="min-h-11" variant="outline">
              <Link href={pageHref(directory.page - 1)}>Anterior</Link>
            </Button>
          ) : null}
          {directory.hasMore ? (
            <Button asChild className="min-h-11" variant="outline">
              <Link href={pageHref(directory.page + 1)}>Próxima página</Link>
            </Button>
          ) : null}
        </nav>
      ) : null}
    </section>
  );
}
