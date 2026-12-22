import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Home OS — acesso privado à sua casa",
  description: "Acesse a casa vinculada à sua conta autorizada.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
