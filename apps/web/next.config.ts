import type { NextConfig } from "next";
import { clerkFrontendOrigin } from "./src/clerk-origin";

const clerkOrigin = clerkFrontendOrigin(
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
);
const clerkSource = clerkOrigin ? ` ${clerkOrigin}` : "";
const developmentScriptEval =
  process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";

const config: NextConfig = {
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        source: "/((?!sign-in(?:/|$)|sign-out(?:/|$)|app(?:/|$)).*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "base-uri 'none'",
              "object-src 'none'",
              "frame-ancestors 'none'",
              `script-src 'self' 'unsafe-inline'${developmentScriptEval}${clerkSource} https://challenges.cloudflare.com https://*.protect.clerk.com`,
              `connect-src 'self'${clerkSource} https://clerk-telemetry.com https://*.clerk-telemetry.com https://img.clerk.com https://*.protect.clerk.com:*`,
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' https://img.clerk.com data:",
              `font-src 'self'${clerkSource}`,
              "frame-src 'self' https://challenges.cloudflare.com https://*.protect.clerk.com",
              "worker-src 'self' blob:",
              "form-action 'self'",
            ].join("; "),
          },
        ],
      },
    ];
  },
};
export default config;
