import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { describe, expect, it } from "vitest";

describe("OpenNext local coordination", () => {
  it("rejects a competing build or Worker command before it runs", async () => {
    const owner = spawn(
      "tooling/open-next-local.sh",
      [
        process.execPath,
        "-e",
        'process.stdout.write("lock-ready\\n"); setTimeout(() => process.exit(0), 1500);',
      ],
      { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] },
    );

    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error("OpenNext lock owner did not start")),
          3000,
        );
        owner.once("error", (error) => {
          clearTimeout(timeout);
          reject(error);
        });
        owner.stdout.once("data", (data: Buffer) => {
          clearTimeout(timeout);
          if (data.toString().includes("lock-ready")) resolve();
          else reject(new Error("Unexpected lock owner output"));
        });
      });

      const contender = spawnSync(
        "tooling/open-next-local.sh",
        [process.execPath, "-e", 'process.stdout.write("should-not-run")'],
        { cwd: process.cwd(), encoding: "utf8", timeout: 3000 },
      );

      expect(contender.status).toBe(75);
      expect(contender.stdout).toBe("");
      expect(contender.stderr).toContain("OpenNext output is in use");
    } finally {
      await once(owner, "exit");
    }
  });
});
