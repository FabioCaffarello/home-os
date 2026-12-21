"use client";

import { Button } from "@/components/ui/button";

export default function HouseholdError({ reset }: { reset: () => void }) {
  return (
    <section
      aria-labelledby="household-error-title"
      className="max-w-2xl"
      role="alert"
    >
      <h1 className="text-2xl font-semibold" id="household-error-title">
        Não foi possível carregar sua casa
      </h1>
      <p className="mt-3 text-muted-foreground">
        Tente novamente. Nenhum detalhe interno do serviço foi exibido.
      </p>
      <Button className="mt-6 min-h-11" onClick={reset} type="button">
        Tentar novamente
      </Button>
    </section>
  );
}
