import { describe, expect, it } from "vitest";

import { InvalidArgumentError } from "../../../../../src/shared/domain/errors/invalid-argument.error";
import { SourceRef } from "../../../../../src/shared/domain/provenance/source-ref.vo";

const build = (overrides: Partial<Parameters<typeof SourceRef.of>[0]> = {}) =>
  SourceRef.of({
    site: "camara",
    collectorId: "camara.deputados.despesas",
    snapshotId: "snap-1",
    pointer: "/dados/0/valorLiquido",
    ...overrides,
  });

describe("SourceRef", () => {
  it("guarda o endereço completo do dado", () => {
    const ref = build();

    expect(ref.site).toBe("camara");
    expect(ref.collectorId).toBe("camara.deputados.despesas");
    expect(ref.snapshotId).toBe("snap-1");
    expect(ref.pointer).toBe("/dados/0/valorLiquido");
  });

  it("normaliza espaços em volta", () => {
    expect(build({ snapshotId: "  snap-1  " }).snapshotId).toBe("snap-1");
  });

  describe("formato", () => {
    it.each(["Camara", "camara deputados", "1camara", ""])(
      "recusa site %p",
      (site) => {
        expect(() => build({ site })).toThrow(/Invalid source site/);
      },
    );

    it.each(["Camara.Deputados", "camara deputados", ""])(
      "recusa collectorId %p",
      (collectorId) => {
        expect(() => build({ collectorId })).toThrow(/Invalid collector id/);
      },
    );

    it("exige snapshotId", () => {
      expect(() => build({ snapshotId: "   " })).toThrow(
        /requires a snapshot id/,
      );
    });
  });

  describe("JSON Pointer", () => {
    it.each(["", "/", "/dados", "/dados/0/valorLiquido", "/a~0b", "/a~1b"])(
      "aceita %p",
      (pointer) => {
        expect(() => build({ pointer })).not.toThrow();
      },
    );

    it.each(["dados/0", "dados", "/a~2b", "/a~"])("recusa %p", (pointer) => {
      expect(() => build({ pointer })).toThrow(InvalidArgumentError);
    });

    it("decompõe em segmentos, desfazendo os escapes", () => {
      expect(
        build({ pointer: "/dados/0/valorLiquido" }).segments(),
      ).toStrictEqual(["dados", "0", "valorLiquido"]);
      expect(build({ pointer: "/a~1b/c~0d" }).segments()).toStrictEqual([
        "a/b",
        "c~d",
      ]);
    });

    it("ponteiro vazio aponta o documento inteiro", () => {
      expect(build({ pointer: "" }).segments()).toStrictEqual([]);
    });
  });

  it("igualdade compara os quatro campos", () => {
    expect(build().equals(build())).toBe(true);
    expect(build().equals(build({ pointer: "/outro" }))).toBe(false);
    expect(build().equals(build({ snapshotId: "snap-2" }))).toBe(false);
    expect(build().equals(null as never)).toBe(false);
    expect(build().equals(undefined as never)).toBe(false);
    expect(build().equals(build({ site: "tse" }))).toBe(false);
    expect(
      build().equals(build({ collectorId: "tse.candidaturas.bens" })),
    ).toBe(false);
  });

  it("toString é legível e único", () => {
    expect(build().toString()).toBe(
      "camara.deputados.despesas@snap-1/dados/0/valorLiquido",
    );
  });

  it("serializa os quatro campos", () => {
    expect(build().toJSON()).toStrictEqual({
      site: "camara",
      collectorId: "camara.deputados.despesas",
      snapshotId: "snap-1",
      pointer: "/dados/0/valorLiquido",
    });
  });
});
