import { describe, expect, it } from "vitest";

import {
  EntityValidationError,
  LoadEntityError,
  SearchValidationError,
  ValidationError,
} from "../../../../../src/shared/domain/validators/validation.error";

describe("erros de validação", () => {
  it("EntityValidationError carrega os erros por campo", () => {
    const error = new EntityValidationError([{ deputyId: ["é obrigatório"] }]);

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("EntityValidationError");
    expect(error.message).toBe("Entity Validation Error");
    expect(error.error).toStrictEqual([{ deputyId: ["é obrigatório"] }]);
    expect(error.count()).toBe(1);
  });

  it("SearchValidationError se distingue de EntityValidationError", () => {
    const error = new SearchValidationError(["sort inválido"]);

    expect(error.name).toBe("SearchValidationError");
    expect(error).not.toBeInstanceOf(EntityValidationError);
  });

  it("LoadEntityError sinaliza dado persistido inconsistente", () => {
    const error = new LoadEntityError([{ amount: ["deve ser decimal"] }]);

    expect(error.name).toBe("LoadEntityError");
    expect(error.message).toBe("LoadEntityError");
    expect(error.count()).toBe(1);
  });

  it("count reflete a quantidade de entradas", () => {
    const error = new EntityValidationError([
      { deputyId: ["é obrigatório"] },
      { amount: ["deve ser positivo"] },
    ]);

    expect(error.count()).toBe(2);
  });

  it("ValidationError é um Error comum", () => {
    expect(new ValidationError("boom")).toBeInstanceOf(Error);
  });
});
