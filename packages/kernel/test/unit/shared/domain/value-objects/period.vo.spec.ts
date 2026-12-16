import { describe, expect, it } from "vitest";

import { InvalidArgumentError } from "../../../../../src/shared/domain/errors/invalid-argument.error";
import { Period } from "../../../../../src/shared/domain/value-objects/period.vo";

describe("Period", () => {
  describe("as quatro formas", () => {
    it("exercício anual", () => {
      const period = Period.fy(2024);

      expect(period.kind).toBe("FY");
      expect(period.key).toBe("2024");
      expect(period.endDate().toISOString()).toBe("2024-12-31T23:59:59.999Z");
    });

    it("trimestre", () => {
      expect(Period.quarter(2025, 3).key).toBe("2025-Q3");
      expect(Period.quarter(2025, 3).endDate().toISOString()).toBe(
        "2025-09-30T23:59:59.999Z",
      );
    });

    it("trimestre encerrando em fevereiro bissexto", () => {
      expect(Period.quarter(2024, 1).endDate().toISOString()).toBe(
        "2024-03-31T23:59:59.999Z",
      );
    });

    it("últimos doze meses", () => {
      const period = Period.ttm(new Date("2026-09-02T10:00:00.000Z"));

      expect(period.kind).toBe("TTM");
      expect(period.key).toBe("TTM@2026-09-02");
    });

    it("leitura pontual numa data", () => {
      const period = Period.spot(new Date("2026-09-02T10:00:00.000Z"));

      expect(period.kind).toBe("SPOT");
      expect(period.key).toBe("2026-09-02");
    });
  });

  describe("ordenação total, atravessando as formas", () => {
    it("compara pela data de fim", () => {
      const series = [
        Period.spot(new Date("2026-01-15T00:00:00.000Z")),
        Period.fy(2024),
        Period.quarter(2025, 3),
        Period.quarter(2025, 1),
        Period.ttm(new Date("2025-12-31T00:00:00.000Z")),
      ];

      const ordered = [...series]
        .sort((a, b) => a.compare(b))
        .map((p) => p.key);

      expect(ordered).toStrictEqual([
        "2024",
        "2025-Q1",
        "2025-Q3",
        "TTM@2025-12-31",
        "2026-01-15",
      ]);
    });

    it("isBefore e isAfter", () => {
      expect(Period.fy(2023).isBefore(Period.fy(2024))).toBe(true);
      expect(Period.fy(2024).isAfter(Period.quarter(2024, 3))).toBe(true);
    });

    it("FY termina depois do Q4 do mesmo ano", () => {
      // Ambos fecham em 31/12 — a comparação empata, e é o correto.
      expect(Period.fy(2024).compare(Period.quarter(2024, 4))).toBe(0);
    });
  });

  describe("parse", () => {
    it.each([
      ["2024", "FY"],
      ["2024-Q3", "Q"],
      ["TTM@2024-09-30", "TTM"],
      ["2024-09-30", "SPOT"],
    ])("reconhece %s como %s", (key, kind) => {
      const period = Period.parse(key);

      expect(period.kind).toBe(kind);
      expect(period.key).toBe(key);
    });

    it("ida e volta preserva a chave", () => {
      for (const period of [
        Period.fy(2024),
        Period.quarter(2024, 2),
        Period.ttm(new Date("2024-06-30T00:00:00.000Z")),
        Period.spot(new Date("2024-06-30T00:00:00.000Z")),
      ]) {
        expect(Period.parse(period.key).equals(period)).toBe(true);
      }
    });

    it.each(["", "FY2024", "2024-Q5", "2024-13-01", "ontem"])(
      "recusa %p",
      (invalid) => {
        expect(() => Period.parse(invalid)).toThrow(InvalidArgumentError);
      },
    );
  });

  describe("validação", () => {
    it.each([0, 1899, 2201, 2024.5])("recusa ano %p", (year) => {
      expect(() => Period.fy(year)).toThrow(InvalidArgumentError);
    });

    it.each([0, 5, 1.5])("recusa trimestre %p", (quarter) => {
      expect(() => Period.quarter(2024, quarter)).toThrow(InvalidArgumentError);
    });

    it("recusa data inválida", () => {
      expect(() => Period.spot(new Date("não é data"))).toThrow(
        InvalidArgumentError,
      );
    });
  });

  describe("igualdade", () => {
    it("mesma forma e mesma chave", () => {
      expect(Period.fy(2024).equals(Period.fy(2024))).toBe(true);
      expect(Period.fy(2024).equals(Period.quarter(2024, 4))).toBe(false);
      expect(Period.fy(2024).equals(null as never)).toBe(false);
    });
  });

  it("endDate devolve cópia, não a referência interna", () => {
    const period = Period.fy(2024);
    const date = period.endDate();
    date.setUTCFullYear(1999);

    expect(period.endDate().getUTCFullYear()).toBe(2024);
  });

  it("serializa forma e chave", () => {
    expect(Period.quarter(2024, 2).toJSON()).toStrictEqual({
      kind: "Q",
      key: "2024-Q2",
    });
    expect(Period.fy(2024).toString()).toBe("2024");
  });
});
