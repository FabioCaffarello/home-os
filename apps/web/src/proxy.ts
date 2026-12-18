import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

const clerk = clerkMiddleware(
  () => NextResponse.next(),
  (request) => {
    const pathname = request.nextUrl.pathname;
    const isAuthenticationPage =
      pathname === "/sign-in" ||
      pathname.startsWith("/sign-in/") ||
      pathname === "/sign-out" ||
      pathname.startsWith("/sign-out/");
    const isProtectedPage = pathname === "/app" || pathname.startsWith("/app/");

    return isAuthenticationPage || isProtectedPage
      ? {
          contentSecurityPolicy: {
            strict: true,
            ...(isAuthenticationPage
              ? { directives: { "img-src": ["data:"] } }
              : {}),
          },
        }
      : {};
  },
);

export default function proxy(...args: Parameters<typeof clerk>) {
  if (args[0].nextUrl.pathname === "/") return NextResponse.next();
  if (
    !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ||
    !process.env.CLERK_SECRET_KEY
  ) {
    return NextResponse.next();
  }
  return clerk(...args);
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|png|gif|svg|ico|woff2?)).*)",
    "/(api|trpc)(.*)",
  ],
};
