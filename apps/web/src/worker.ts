import { Hono } from "hono";
import { clerkMiddleware, getAuth } from "@clerk/hono";
import { IdentitySubject, authorizeApplicationUser } from "@home-os/core";
import { openDatabase } from "@home-os/database";
import { checkDependencies } from "./server/composition";
import { PostgresApplicationUserRepository } from "./server/identity/postgres-application-user.repository";
import {
  clerkFrontendApiOrigin,
  createContentSecurityPolicy,
} from "./server/security-headers";

type Bindings = {
  ASSETS: Fetcher;
  HOME_OS_BUILD_REVISION?: string;
  CLERK_PUBLISHABLE_KEY?: string;
  CLERK_SECRET_KEY?: string;
  HYPERDRIVE?: Hyperdrive;
  OBJECTS?: R2Bucket;
};
const app = new Hono<{
  Bindings: Bindings;
  Variables: { homeOsUser: { userId: string } };
}>();
app.use("*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Robots-Tag", "noindex, nofollow");
  c.header(
    "Content-Security-Policy",
    createContentSecurityPolicy(c.env.CLERK_PUBLISHABLE_KEY),
  );
});
app.get("/api/health/live", (c) => c.json({ status: "healthy" }));
app.get("/api/health/ready", async (c) => {
  c.header("Cache-Control", "no-store");
  if (
    !c.env.HYPERDRIVE ||
    !c.env.OBJECTS ||
    !c.env.CLERK_SECRET_KEY ||
    !clerkFrontendApiOrigin(c.env.CLERK_PUBLISHABLE_KEY)
  )
    return c.json({ status: "not configured" }, 503);
  try {
    await checkDependencies(c.env.HYPERDRIVE, c.env.OBJECTS);
    return c.json({ status: "healthy" });
  } catch {
    return c.json({ status: "unavailable" }, 503);
  }
});
app.use("/api/app/*", async (c, next) => {
  if (!c.env.CLERK_SECRET_KEY || !c.env.CLERK_PUBLISHABLE_KEY)
    return c.json({ status: "identity not configured" }, 503);
  let rejection: Response | undefined;
  const response = await clerkMiddleware({
    secretKey: c.env.CLERK_SECRET_KEY,
    publishableKey: c.env.CLERK_PUBLISHABLE_KEY,
  })(c, async () => {
    const { userId } = getAuth(c);
    if (!userId) {
      rejection = c.json({ status: "unauthenticated" }, 401);
      return;
    }
    if (!c.env.HYPERDRIVE) {
      rejection = c.json({ status: "unavailable" }, 503);
      return;
    }

    const subject = IdentitySubject.parse(userId);
    if (!subject.ok) {
      rejection = c.json({ status: "forbidden" }, 403);
      return;
    }
    const database = openDatabase(c.env.HYPERDRIVE.connectionString);
    let principal: { userId: string } | undefined;
    let closeFailed = false;
    try {
      const authorization = await authorizeApplicationUser(
        subject.value,
        new PostgresApplicationUserRepository(database.db),
      );
      if (authorization.ok)
        principal = { userId: authorization.value.userId.toString() };
    } catch {
      rejection = c.json({ status: "unavailable" }, 503);
      return;
    } finally {
      try {
        await database.close();
      } catch {
        closeFailed = true;
      }
    }
    if (closeFailed) {
      rejection = c.json({ status: "unavailable" }, 503);
      return;
    }
    if (!principal) {
      rejection = c.json({ status: "forbidden" }, 403);
      return;
    }
    c.set("homeOsUser", principal);
    await next();
  });
  return rejection ?? response;
});
app.get("/api/app/session", (c) => c.json({ authenticated: true }));
app.get("/api/meta", (c) =>
  c.json({
    name: "Home OS",
    stage: "Engineering Foundation",
    revision: c.env.HOME_OS_BUILD_REVISION ?? "local",
  }),
);
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));
export default app;
