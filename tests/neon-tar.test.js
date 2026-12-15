import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";

it("extracts a local synthetic archive using the patched node-pre-gyp install path", async () => {
  const require = createRequire(import.meta.url);
  const neon = createRequire(require.resolve("neon"));
  const runtime = createRequire(neon.resolve("@neon/config-runtime"));
  const nft = createRequire(runtime.resolve("@vercel/nft"));
  const preGypPath = nft.resolve("@mapbox/node-pre-gyp");
  const preGyp = createRequire(preGypPath);
  const tar = preGyp("tar");
  const install = preGyp("./install.js");
  const dir = mkdtempSync(join(tmpdir(), "home-os-tar-"));
  try {
    mkdirSync(join(dir, "package"));
    writeFileSync(join(dir, "package", "fixture.node"), "synthetic");
    await tar.create(
      { cwd: dir, file: join(dir, "archive.tar.gz"), gzip: true },
      ["package"],
    );
    const fake = {
      package_json: {
        name: "f0-fixture",
        version: "1.0.0",
        main: "index.js",
        binary: {
          module_name: "fixture",
          module_path: "out",
          host: pathToFileURL(`${dir}/`).href,
          package_name: "archive.tar.gz",
        },
      },
      opts: { module_root: dir },
      todo: [],
    };
    await new Promise((resolve, reject) =>
      install(fake, [], (error) => (error ? reject(error) : resolve())),
    );
    expect(readFileSync(join(dir, "out", "fixture.node"), "utf8")).toBe(
      "synthetic",
    );
    const child = spawnSync(
      process.execPath,
      [
        "-e",
        `const {createRequire}=require('node:module'); const run=createRequire(process.env.HOME_TEST_PRE_GYP)('./package.js'); const cfg=JSON.parse(process.env.HOME_TEST_CONFIG); run(cfg, [], e => {if(e){console.error(e.message); process.exitCode=1}});`,
      ],
      {
        cwd: dir,
        encoding: "utf8",
        env: {
          ...process.env,
          HOME_TEST_PRE_GYP: preGypPath,
          HOME_TEST_CONFIG: JSON.stringify(fake),
        },
      },
    );
    expect(child.status, child.stderr).toBe(0);
    mkdirSync(join(dir, "repacked"));
    await tar.extract({
      file: join(dir, "build/stage/archive.tar.gz"),
      cwd: join(dir, "repacked"),
      strip: 1,
    });
    expect(readFileSync(join(dir, "repacked/fixture.node"), "utf8")).toBe(
      "synthetic",
    );
    writeFileSync(join(dir, "archive.tar.gz"), "invalid archive");
    fake.package_json.binary.module_path = "bad-out";
    await expect(
      new Promise((resolve, reject) =>
        install(fake, [], (error) => (error ? reject(error) : resolve())),
      ),
    ).rejects.toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
