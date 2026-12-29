import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Home OS — vida compartilhada, acordos claros",
  description:
    "Um espaço privado para organizar as pessoas da casa e acompanhar os acordos compartilhados.",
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
