import { Suspense } from "react";
import { SignOutControl } from "@/components/layout/sign-out-control";

export const dynamic = "force-dynamic";

export default function SignOutPage() {
  if (
    !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ||
    !process.env.CLERK_SECRET_KEY
  ) {
    return (
      <main>
        <h1>Saída indisponível</h1>
        <p>A autenticação ainda não está configurada.</p>
      </main>
    );
  }
  return (
    <main>
      <h1>Encerrar sessão</h1>
      <Suspense fallback={<p>Carregando...</p>}>
        <SignOutControl />
      </Suspense>
    </main>
  );
}
