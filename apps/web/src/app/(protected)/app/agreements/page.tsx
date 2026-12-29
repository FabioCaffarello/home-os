import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  AgreementDecisions,
  AgreementProposalForm,
  boundAgreementDecisionAction,
  boundAgreementWithdrawalAction,
  proposeAgreementAction,
} from "@/features/agreements";
import { loadAgreementPage } from "@/server/agreements/agreements";

function percentage(basisPoints: number) {
  return `${new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(basisPoints / 100)}%`;
}

function when(value: string | null) {
  if (!value) return "Ainda não ativada";
  return `${new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value))} UTC`;
}

export default async function AgreementsPage() {
  const data = await loadAgreementPage();
  if (data.status === "onboarding")
    return (
      <Card>
        <CardHeader>
          <CardTitle>Acordos</CardTitle>
          <CardDescription>
            Crie ou selecione uma casa para consultar acordos.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline">
            <Link href="/app/household">Abrir Casa</Link>
          </Button>
        </CardContent>
      </Card>
    );
  if (data.status === "selection-unavailable")
    return (
      <Alert role="alert">
        Não foi possível resolver a casa selecionada. Escolha uma casa
        autorizada e tente novamente.
      </Alert>
    );
  if (data.status === "denied")
    return (
      <Alert role="alert">
        Esta página está disponível somente para participantes autorizados do
        acordo.
      </Alert>
    );
  if (data.status !== "available")
    return (
      <Alert role="alert">
        Não foi possível carregar os acordos agora. Tente novamente.
      </Alert>
    );

  const pending =
    data.versions.find((version) => version.state === "proposed") ?? null;
  const active =
    data.versions.find((version) => version.state === "active") ?? null;
  const confirm = data.canDecideVersionId
    ? boundAgreementDecisionAction.bind(
        null,
        data.canDecideVersionId,
        "confirm",
      )
    : undefined;
  const reject = data.canDecideVersionId
    ? boundAgreementDecisionAction.bind(null, data.canDecideVersionId, "reject")
    : undefined;
  const withdraw = data.canWithdrawVersionId
    ? boundAgreementWithdrawalAction.bind(null, data.canWithdrawVersionId)
    : undefined;
  const proposal = data.canPropose
    ? proposeAgreementAction.bind(
        null,
        data.household.id,
        data.agreementId,
        crypto.randomUUID(),
        data.activeVersionId,
      )
    : undefined;
  const defaults = pending?.participants ?? active?.participants ?? [];

  return (
    <section className="space-y-8" aria-labelledby="agreements-heading">
      <header>
        <p className="text-sm font-medium text-muted-foreground">
          {data.household.name}
        </p>
        <h1
          className="mt-1 text-page-title font-semibold tracking-tight"
          id="agreements-heading"
        >
          Acordo de despesas compartilhadas
        </h1>
        <p className="mt-3 max-w-3xl text-muted-foreground">
          Os pesos são acordados explicitamente e permanecem válidos até uma
          nova versão ser confirmada por todas as pessoas participantes.
        </p>
      </header>

      {data.blocked ? (
        <Alert role="alert">
          Este acordo está bloqueado porque uma membership necessária foi
          encerrada. O histórico continua disponível. Uma nova versão precisa
          definir participantes atuais e receber todas as confirmações antes de
          voltar a vigorar.
        </Alert>
      ) : null}

      {active ? (
        <section
          aria-labelledby="agreement-current-heading"
          className="border-t border-border pt-6"
        >
          <h2
            className="text-section-title font-semibold"
            id="agreement-current-heading"
          >
            Termos vigentes · versão {active.sequence}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Vigente desde {when(active.effectiveFrom)}
            {active.effectiveUntil ? ` até ${when(active.effectiveUntil)}` : ""}
            .
          </p>
          <ul
            className="mt-3 divide-y divide-border border-y border-border"
            aria-label="Pesos vigentes"
          >
            {active.participants.map((participant) => (
              <li
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 py-3"
                key={participant.membershipId}
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {participant.displayName}
                </span>
                <strong className="whitespace-nowrap text-right tabular-nums">
                  {percentage(participant.weightBasisPoints)}
                </strong>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <section
          aria-labelledby="agreement-current-heading"
          className="border-t border-border pt-6"
        >
          <h2
            className="text-section-title font-semibold"
            id="agreement-current-heading"
          >
            Nenhum acordo vigente
          </h2>
          <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
            Uma proposta só passa a valer depois que todas as pessoas incluídas
            confirmarem a versão.
          </p>
        </section>
      )}

      {pending ? (
        <section
          aria-labelledby="agreement-proposal-heading"
          className="border-t border-border pt-6"
        >
          <h2
            className="text-section-title font-semibold"
            id="agreement-proposal-heading"
          >
            Proposta pendente · versão {pending.sequence}
          </h2>
          <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
            {active
              ? "Os termos vigentes continuam valendo até todas as pessoas confirmarem esta proposta."
              : "Esta proposta só passa a valer depois que todas as pessoas participantes confirmarem."}{" "}
            Enviada em {when(pending.proposedAt)}.
          </p>
          <ul
            className="mt-3 divide-y divide-border border-y border-border"
            aria-label="Pesos propostos e confirmações"
          >
            {pending.participants.map((participant) => (
              <li
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3"
                key={participant.membershipId}
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {participant.displayName}
                </span>
                <strong className="whitespace-nowrap text-right tabular-nums">
                  {percentage(participant.weightBasisPoints)}
                </strong>
                <span className="col-span-2 text-sm text-muted-foreground sm:col-span-1 sm:col-start-2 sm:text-right">
                  {participant.consent === "confirmed"
                    ? "Confirmado"
                    : participant.consent === "rejected"
                      ? "Rejeitado"
                      : "Aguardando"}
                </span>
              </li>
            ))}
          </ul>
          {confirm || reject || withdraw ? (
            <AgreementDecisions
              {...(confirm ? { confirmAction: confirm } : {})}
              {...(reject ? { rejectAction: reject } : {})}
              {...(withdraw ? { withdrawAction: withdraw } : {})}
            />
          ) : (
            <p className="mt-4 text-sm text-muted-foreground">
              A proposta aguarda a decisão de seus participantes.
            </p>
          )}
        </section>
      ) : null}

      {proposal ? (
        <AgreementProposalForm
          action={proposal}
          candidates={data.candidates}
          currentParticipants={defaults}
        />
      ) : null}

      <section aria-labelledby="agreement-history-heading">
        <h2 className="text-xl font-semibold" id="agreement-history-heading">
          Histórico de versões
        </h2>
        {data.versions.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Ainda não há versões propostas.
          </p>
        ) : (
          <ol className="mt-3 divide-y divide-border border-y border-border">
            {data.versions.map((version) => (
              <li className="py-4" key={version.id}>
                <h3 className="font-semibold">
                  Versão {version.sequence} ·{" "}
                  {version.state === "active"
                    ? "vigente"
                    : version.state === "superseded"
                      ? "substituída"
                      : version.state === "rejected"
                        ? "rejeitada"
                        : version.state === "withdrawn"
                          ? "retirada"
                          : "aguardando confirmações"}
                </h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Proposta em {when(version.proposedAt)}. Vigência:{" "}
                  {when(version.effectiveFrom)}
                  {version.effectiveUntil
                    ? ` — ${when(version.effectiveUntil)}`
                    : ""}
                  .
                </p>
              </li>
            ))}
          </ol>
        )}
      </section>
    </section>
  );
}
