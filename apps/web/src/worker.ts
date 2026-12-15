import { version } from "../../../package.json";
import { Hono } from "hono";
import { checkDependencies } from "./server/composition";

type Bindings = {
  ASSETS: Fetcher;
  HOME_OS_BUILD_REVISION?: string;
  HYPERDRIVE?: Hyperdrive;
  OBJECTS?: R2Bucket;
};
const app = new Hono<{ Bindings: Bindings }>();
app.use("*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Robots-Tag", "noindex, nofollow");
  c.header(
    "Content-Security-Policy",
    "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  );
});
app.get("/api/health/live", (c) => c.json({ status: "healthy" }));
app.get("/api/health/ready", async (c) => {
  c.header("Cache-Control", "no-store");
  if (!c.env.HYPERDRIVE || !c.env.OBJECTS)
    return c.json({ status: "not configured" }, 503);
  try {
    await checkDependencies(c.env.HYPERDRIVE, c.env.OBJECTS);
    return c.json({ status: "healthy" });
  } catch {
    return c.json({ status: "unavailable" }, 503);
  }
});
app.get("/api/meta", (c) =>
  c.json({
    name: "Home OS",
    stage: "Engineering Foundation",
    version,
    revision: c.env.HOME_OS_BUILD_REVISION ?? "local",
  }),
);
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));
export default app;
