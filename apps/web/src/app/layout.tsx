import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Home OS — sua casa, com mais clareza",
  description:
    "Um espaço privado para organizar o que faz parte da vida da sua casa, com clareza e cuidado.",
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
