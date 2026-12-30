"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const items = [
  { href: "/app", label: "Início" },
  { href: "/app/finances", label: "Finanças" },
  { href: "/app/household", label: "Casa" },
  { href: "/app/agreements", label: "Acordos" },
] as const;

export function AppNavigation() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Navegação da aplicação"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card pb-[calc(env(safe-area-inset-bottom)+0.5rem)] lg:static lg:inset-auto lg:z-auto lg:w-auto lg:border-0 lg:bg-transparent lg:pb-0"
    >
      <ul className="mx-auto flex min-h-14 w-full max-w-6xl items-stretch gap-1 px-2 lg:min-h-0 lg:w-auto lg:gap-1 lg:px-0">
        {items.map((item) => {
          const current =
            pathname === item.href ||
            ((item.href === "/app/household" ||
              item.href === "/app/finances") &&
              pathname.startsWith(`${item.href}/`));
          return (
            <li className="min-w-0 flex-1 lg:flex-none" key={item.href}>
              <Link
                aria-current={current ? "page" : undefined}
                className={cn(
                  "flex min-h-12 w-full items-center justify-center rounded-md px-2 py-2 text-center text-xs font-medium leading-tight transition-colors motion-reduce:transition-none lg:min-h-11 lg:w-auto lg:px-3 lg:text-sm",
                  current
                    ? "bg-secondary text-foreground"
                    : "text-muted-foreground hover:bg-secondary/70 hover:text-foreground",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                )}
                href={item.href}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
