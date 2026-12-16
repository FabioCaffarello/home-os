import { describe, expect, it } from "vitest";

import { InsufficientEvidenceError } from "../../../../../src/shared/domain/errors/insufficient-evidence.error";
import { InvalidArgumentError } from "../../../../../src/shared/domain/errors/invalid-argument.error";

describe("InsufficientEvidenceError", () => {
  it("diz o que falta na própria mensagem", () => {
    const error = new InsufficientEvidenceError({
      subject: "evolução patrimonial do parlamentar 204554",
      missing: ["declaração de bens 2022", "declaração de bens 2018"],
    });

    expect(error.message).toBe(
      "Evidência insuficiente para evolução patrimonial do parlamentar 204554: faltam declaração de bens 2022, declaração de bens 2018.",
    );
    expect(error.name).toBe("InsufficientEvidenceError");
    expect(error).toBeInstanceOf(Error);
  });

  it("carrega o que falta e o que isso bloqueia", () => {
    const error = new InsufficientEvidenceError({
      subject: "dossiê do parlamentar 204554",
      missing: ["despesas de gabinete de 2025"],
      blocks: ["comparação com os pares de SP", "série de gastos"],
    });

    expect(error.missing).toEqual(["despesas de gabinete de 2025"]);
    expect(error.blocks).toEqual([
      "comparação com os pares de SP",
      "série de gastos",
    ]);
  });

  it("sem `blocks`, a lista é vazia e não indefinida", () => {
    const error = new InsufficientEvidenceError({
      subject: "x",
      missing: ["y"],
    });
    expect(error.blocks).toEqual([]);
  });

  it("recusa ser construído sem dizer o que falta", () => {
    // Um "não sei" sem motivo é indistinguível de um bug engolido.
    expect(
      () => new InsufficientEvidenceError({ subject: "x", missing: [] }),
    ).toThrow(InvalidArgumentError);
  });

  it("copia as listas: mutar a entrada não muda o erro", () => {
    const missing = ["a"];
    const blocks = ["b"];
    const error = new InsufficientEvidenceError({
      subject: "x",
      missing,
      blocks,
    });

    missing.push("c");
    blocks.push("d");

    expect(error.missing).toEqual(["a"]);
    expect(error.blocks).toEqual(["b"]);
  });
});
