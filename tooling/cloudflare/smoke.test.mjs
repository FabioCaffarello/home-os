import { describe, expect, it, vi } from "vitest";
import { verifyDeployedApplication, verifyPublicLanding } from "./smoke.mjs";

const token = { clientId: "access-client-id", clientSecret: "access-secret" };

function response(status, body = "", headers = {}) {
  return new Response(body, { status, headers });
}

describe("Cloudflare Access maintenance smoke support", () => {
  it("sends a complete service token only to the configured public origin", async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (new URL(url).hostname === "worker.example") return response(404);
      const path = new URL(url).pathname;
      if (path === "/")
        return response(200, "<html></html>", {
          "content-type": "text/html",
        });
      if (path === "/api/health/live" || path === "/api/health/ready")
        return response(200, JSON.stringify({ status: "healthy" }));
      if (path === "/api/meta")
        return response(200, JSON.stringify({ revision: "a".repeat(40) }));
      if (path === "/api/app/session")
        return response(401, "", { "cache-control": "no-store" });
      return response(200, '<html><script nonce="x"></script></html>', {
        "content-type": "text/html",
        "content-security-policy": "script-src 'nonce-x' 'strict-dynamic'",
      });
    });

    await verifyDeployedApplication({
      publicUrl: "https://home.example",
      workersDevUrl: "https://worker.example",
      revision: "a".repeat(40),
      accessServiceToken: token,
      fetchImpl,
      revisionPoll: { attempts: 1, delayMs: 0 },
    });

    const publicCalls = fetchImpl.mock.calls.filter(
      ([url]) => new URL(url).hostname === "home.example",
    );
    expect(publicCalls.length).toBe(6);
    for (const [, options] of publicCalls) {
      expect(options.headers).toEqual({
        "CF-Access-Client-Id": token.clientId,
        "CF-Access-Client-Secret": token.clientSecret,
      });
    }
    const workersDevCall = fetchImpl.mock.calls.find(
      ([url]) => new URL(url).hostname === "worker.example",
    );
    expect(workersDevCall[1].headers).toBeUndefined();
  });

  it("fails closed when only half of the service token is configured", async () => {
    const fetchImpl = vi.fn();
    await expect(
      verifyPublicLanding({
        publicUrl: "https://home.example",
        accessServiceToken: { clientId: token.clientId },
        fetchImpl,
      }),
    ).rejects.toThrow("service-token configuration is incomplete");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("keeps anonymous smoke behavior when no service token is configured", async () => {
    const fetchImpl = vi.fn(async () =>
      response(200, "<html></html>", { "content-type": "text/html" }),
    );
    await verifyPublicLanding({
      publicUrl: "https://home.example",
      fetchImpl,
    });
    expect(fetchImpl.mock.calls[0][1].headers).toBeUndefined();
  });
});
