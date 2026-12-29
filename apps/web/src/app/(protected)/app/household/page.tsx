import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/patterns/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  AdmissionRequestPanel,
  CreateHouseholdForm,
  HouseholdMemberList,
  HouseholdNameEditor,
  InvitationAdminPanel,
} from "@/features/household";
import {
  bindChangeHouseholdMemberRoleAction,
  bindDecisionInvitationAction,
  bindIssueInvitationAction,
  bindLeaveHouseholdAction,
  bindRemoveHouseholdMemberAction,
  bindRenameHouseholdAction,
  bindRevokeInvitationAction,
  bindWithdrawAdmissionAction,
  claimInvitationAction,
  createHouseholdAction,
  loadHouseholdInvitations,
  loadMyAdmissionRequests,
} from "@/features/household/server";
import { loadHouseholdDirectory } from "@/server/household/access";

export const dynamic = "force-dynamic";

function Denied() {
  return (
    <section aria-labelledby="household-denied-title" className="max-w-2xl">
      <Alert role="alert">
        <h1 className="font-semibold" id="household-denied-title">
          Acesso não autorizado
        </h1>
        <p className="mt-1 text-muted-foreground">
          Esta conta não tem acesso ativo ao Home OS. Fale com a pessoa
          responsável pela administração do acesso.
        </p>
      </Alert>
    </section>
  );
}

function Unavailable() {
  return (
    <section
      aria-labelledby="household-unavailable-title"
      className="max-w-2xl"
    >
      <h1
        className="text-page-title font-semibold"
        id="household-unavailable-title"
      >
        Não foi possível carregar sua casa
      </h1>
      <p className="mt-3 text-muted-foreground">
        O serviço está temporariamente indisponível. Tente novamente em alguns
        instantes.
      </p>
      <Button asChild className="mt-6 min-h-11">
        <Link href="/app/household">Tentar novamente</Link>
      </Button>
    </section>
  );
}

function selectedPage(value: string | string[] | undefined): number {
  if (typeof value !== "string" || !/^\d+$/u.test(value)) return 1;
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

export default async function HouseholdPage({
  searchParams,
}: {
  searchParams: Promise<{
    membersPage?: string | string[];
    membershipStatus?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const result = await loadHouseholdDirectory(selectedPage(params.membersPage));
  if (result.status === "invalid-page") redirect("/app/household");
  if (result.status === "unauthenticated")
    redirect("/sign-in?redirect_url=%2Fapp%2Fhousehold");
  if (result.status === "forbidden") return <Denied />;
  if (result.status === "unavailable") return <Unavailable />;

  const admission = await loadMyAdmissionRequests();
  const ownRequest =
    admission?.status === "authorized" && admission.value.ok
      ? admission.value.value
      : null;
  const householdInvitations =
    result.status === "selected" && result.household.role === "administrator"
      ? await loadHouseholdInvitations()
      : null;

  return (
    <section className="max-w-3xl">
      <PageHeader
        {...(result.status === "onboarding"
          ? {
              description:
                "Use um convite para entrar em uma casa ou crie uma nova.",
            }
          : {})}
        eyebrow="Casa"
        title={
          result.status === "selected"
            ? result.household.name
            : result.status === "onboarding"
              ? "Entre ou crie uma casa"
              : "Sua casa precisa de atenção"
        }
      />
      {params.membershipStatus === "left" ||
      params.membershipStatus === "removed" ? (
        <Alert className="mt-5" role="status">
          {params.membershipStatus === "left"
            ? "Você saiu desta casa. Se tiver outro acesso, escolha a casa no seletor."
            : "O acesso à casa foi encerrado."}
        </Alert>
      ) : null}
      {result.status === "selected" ? (
        <div className="mt-7">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">Seu acesso</span>
            <Badge
              variant={
                result.household.role === "administrator"
                  ? "default"
                  : "secondary"
              }
            >
              {result.household.role === "administrator"
                ? "Administrador"
                : "Membro"}
            </Badge>
          </p>
          <nav
            aria-label="Seções desta casa"
            className="mt-5 flex flex-wrap gap-x-4 border-y border-border"
          >
            <a
              className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              href="#household-profile"
            >
              Perfil
            </a>
            <a
              className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              href="#household-participants-title"
            >
              Pessoas
            </a>
            <a
              className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              href="#join-with-invitation"
            >
              Usar convite
            </a>
            {result.household.role === "administrator" ? (
              <a
                className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                href="#manage-household-invitations"
              >
                Administrar convites
              </a>
            ) : null}
          </nav>
          {result.household.role === "administrator" ? (
            <HouseholdNameEditor
              action={bindRenameHouseholdAction(result.household.id)}
              currentName={result.household.name}
            />
          ) : (
            <section
              aria-labelledby="household-profile-title"
              className="mt-8 border-t border-border pt-6"
              id="household-profile"
            >
              <h2
                className="text-lg font-semibold"
                id="household-profile-title"
              >
                Perfil da casa
              </h2>
              <p className="mt-3 text-sm text-muted-foreground">
                Somente administradores podem alterar o nome da casa.
              </p>
            </section>
          )}
          <HouseholdMemberList
            leaveAction={
              result.status === "selected"
                ? bindLeaveHouseholdAction({
                    householdId: result.household.id,
                    membershipId: result.viewerMembershipId,
                    expectedRoleVersion: result.viewerRoleVersion,
                  })
                : undefined
            }
            roleActions={
              result.household.role === "administrator"
                ? result.membershipActionTargets.map((target, index) => ({
                    ...(target.active
                      ? {
                          promote: bindChangeHouseholdMemberRoleAction({
                            householdId: result.household.id,
                            membershipId: target.membershipId,
                            targetUserId: target.userId,
                            expectedRoleVersion: target.roleVersion,
                            expectedActorRoleVersion: target.actorRoleVersion,
                            role: "administrator" as const,
                          }),
                          demote: bindChangeHouseholdMemberRoleAction({
                            householdId: result.household.id,
                            membershipId: target.membershipId,
                            targetUserId: target.userId,
                            expectedRoleVersion: target.roleVersion,
                            expectedActorRoleVersion: target.actorRoleVersion,
                            role: "member" as const,
                          }),
                        }
                      : {}),
                    ...(!result.participants[index]?.isCurrentUser
                      ? {
                          remove: bindRemoveHouseholdMemberAction({
                            householdId: result.household.id,
                            membershipId: target.membershipId,
                            targetUserId: target.userId,
                            expectedTargetRoleVersion: target.roleVersion,
                            expectedActorRoleVersion: target.actorRoleVersion,
                          }),
                        }
                      : {}),
                  }))
                : undefined
            }
            directory={{
              household: {
                name: result.household.name,
                role: result.household.role,
              },
              participants: result.participants,
              page: result.page,
              hasMore: result.hasMore,
              profiles: result.profiles,
            }}
          />
          <AdmissionRequestPanel
            requests={(ownRequest ?? []).map((item) => ({
              request: {
                id: item.id.toString(),
                state: item.state,
                claimedAt: item.claimedAt?.toISOString() ?? null,
                requestExpiresAt: item.requestExpiresAt?.toISOString() ?? null,
              },
              withdrawAction: bindWithdrawAdmissionAction(item.id.toString()),
            }))}
            claimAction={claimInvitationAction}
          />
          {result.household.role === "administrator" ? (
            <InvitationAdminPanel
              invitations={(householdInvitations?.status === "authorized" &&
              householdInvitations.value.ok
                ? householdInvitations.value.value
                : []
              ).map((invitation) => ({
                ...invitation,
                revokeAction: bindRevokeInvitationAction(invitation.id),
                approveAction: bindDecisionInvitationAction(
                  invitation.id,
                  "approved",
                ),
                rejectAction: bindDecisionInvitationAction(
                  invitation.id,
                  "rejected",
                ),
              }))}
              requestKey={crypto.randomUUID()}
              issueAction={bindIssueInvitationAction(result.household.id)}
            />
          ) : null}
        </div>
      ) : result.status === "onboarding" ? (
        <div className="mt-7">
          <div id="join-with-invitation">
            <AdmissionRequestPanel
              requests={(ownRequest ?? []).map((item) => ({
                request: {
                  id: item.id.toString(),
                  state: item.state,
                  claimedAt: item.claimedAt?.toISOString() ?? null,
                  requestExpiresAt:
                    item.requestExpiresAt?.toISOString() ?? null,
                },
                withdrawAction: bindWithdrawAdmissionAction(item.id.toString()),
              }))}
              claimAction={claimInvitationAction}
            />
          </div>
          <Card className="mt-5" id="create-household">
            <CardHeader>
              <CardTitle>Crie sua casa</CardTitle>
              <CardDescription>
                Dê à sua casa um nome fácil de reconhecer.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <CreateHouseholdForm
                action={createHouseholdAction}
                requestKey={crypto.randomUUID()}
              />
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="mt-7 max-w-2xl">
          <AdmissionRequestPanel
            requests={(ownRequest ?? []).map((item) => ({
              request: {
                id: item.id.toString(),
                state: item.state,
                claimedAt: item.claimedAt?.toISOString() ?? null,
                requestExpiresAt: item.requestExpiresAt?.toISOString() ?? null,
              },
              withdrawAction: bindWithdrawAdmissionAction(item.id.toString()),
            }))}
            claimAction={claimInvitationAction}
          />
          <Alert role="alert">
            <h2 className="font-semibold">A casa precisa de atenção</h2>
            <p className="mt-1 text-muted-foreground">
              Não foi possível confirmar sua casa selecionada. Fale com a pessoa
              responsável pela administração do acesso.
            </p>
          </Alert>
        </div>
      )}
    </section>
  );
}
