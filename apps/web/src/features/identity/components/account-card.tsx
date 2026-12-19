import { Card } from "@/components/ui/card";

export function AccountCard({
  displayName,
  emailAddress,
}: {
  displayName: string;
  emailAddress?: string;
}) {
  return (
    <section
      aria-labelledby="identity-account-heading"
      className="mt-8 max-w-3xl"
    >
      <Card className="p-6 sm:p-8">
        <h2 className="text-lg font-semibold" id="identity-account-heading">
          Sua conta
        </h2>
        <p className="mt-4 text-xl font-medium">{displayName}</p>
        {emailAddress ? (
          <p className="mt-1 text-muted-foreground">{emailAddress}</p>
        ) : null}
        <p className="mt-5 text-sm text-muted-foreground">
          Perfil gerenciado pela sua conta de identidade.
        </p>
      </Card>
    </section>
  );
}
