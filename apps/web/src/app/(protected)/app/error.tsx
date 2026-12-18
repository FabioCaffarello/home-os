"use client";

import { Button } from "@/components/ui/button";

export default function ProtectedHomeError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <section aria-labelledby="error-title" className="max-w-2xl" role="alert">
      <h1 className="text-2xl font-semibold" id="error-title">
        Não foi possível verificar seu acesso
      </h1>
      <p className="mt-3 text-muted-foreground">
        Tente novamente. Nenhum detalhe interno do serviço foi exibido.
      </p>
      <Button className="mt-6 h-auto min-h-11" onClick={reset} type="button">
        Tentar novamente
      </Button>
    </section>
  );
}
