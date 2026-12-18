"use client";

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
      <button
        className="mt-6 inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        onClick={reset}
        type="button"
      >
        Tentar novamente
      </button>
    </section>
  );
}
