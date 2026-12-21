import { SignIn } from "@clerk/nextjs";
import { Suspense } from "react";

export const dynamic = "force-dynamic";

export default function SignInPage() {
  if (
    !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ||
    !process.env.CLERK_SECRET_KEY
  ) {
    return (
      <main>
        <h1>Login indisponível</h1>
        <p>A autenticação ainda não está configurada.</p>
      </main>
    );
  }
  return (
    <main>
      <Suspense fallback={<p>Carregando login...</p>}>
        <SignIn
          routing="path"
          path="/sign-in"
          fallbackRedirectUrl="/app"
          withSignUp={false}
          transferable={false}
        />
      </Suspense>
    </main>
  );
}
