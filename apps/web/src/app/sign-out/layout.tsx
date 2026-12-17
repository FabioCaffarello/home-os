import { ClerkProvider } from "@clerk/nextjs";

export default function SignOutLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ? (
    <ClerkProvider>{children}</ClerkProvider>
  ) : (
    children
  );
}
