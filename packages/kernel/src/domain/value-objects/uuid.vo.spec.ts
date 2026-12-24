import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { sequentialUuidGenerator } from "../../../test/support/sequential-uuid";
import { InvalidUuidError, Uuid } from "./uuid.vo";

const nextUuid = sequentialUuidGenerator();

describe("Uuid", () => {
  let validateSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    validateSpy = vi.spyOn(Uuid.prototype as never, "validate");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("lança quando o uuid é inválido", () => {
    expect(() => new Uuid("invalid-uuid")).toThrow(new InvalidUuidError());
    expect(validateSpy).toHaveBeenCalledTimes(1);
  });

  test("gera um uuid válido", () => {
    const uuid = Uuid.generate(nextUuid);

    expect(uuid.id).toBeDefined();
    expect(new Uuid(uuid.id).id).toBe(uuid.id);
    expect(validateSpy).toHaveBeenCalledTimes(2);
  });

  test("valida o resultado do gerador e propaga falhas", () => {
    expect(() => Uuid.generate(() => "invalid")).toThrow(InvalidUuidError);
    expect(() =>
      Uuid.generate(() => {
        throw new Error("generator failed");
      }),
    ).toThrow("generator failed");
  });

  test("aceita um uuid válido", () => {
    const uuid = new Uuid("c3e9b0d0-7b6f-4a8e-8e1f-3f9e6a2f7e3c");

    expect(uuid.id).toBe("c3e9b0d0-7b6f-4a8e-8e1f-3f9e6a2f7e3c");
    expect(uuid.toString()).toBe("c3e9b0d0-7b6f-4a8e-8e1f-3f9e6a2f7e3c");
    expect(validateSpy).toHaveBeenCalledTimes(1);
  });

  test("aceita o nil uuid, como o pacote `uuid` fazia", () => {
    expect(
      () => new Uuid("00000000-0000-0000-0000-000000000000"),
    ).not.toThrow();
  });

  test.each([
    "c3e9b0d0-7b6f-6a8e-8e1f-3f9e6a2f7e3c", // versão 6, fora da faixa 1–5
    "c3e9b0d0-7b6f-4a8e-ce1f-3f9e6a2f7e3c", // variante inválida
    "c3e9b0d07b6f4a8e8e1f3f9e6a2f7e3c", // sem hífens
    "",
  ])("rejeita %s", (invalid) => {
    expect(() => new Uuid(invalid)).toThrow(InvalidUuidError);
  });

  test("keeps a validated identifier immutable at runtime", () => {
    const uuid = new Uuid("123e4567-e89b-42d3-a456-426614174000");

    expect(() => Object.assign(uuid, { id: "invalid" })).toThrow(TypeError);
    expect(uuid.toString()).toBe("123e4567-e89b-42d3-a456-426614174000");
  });

  test("dois Uuid com o mesmo id são iguais", () => {
    const id = Uuid.generate(nextUuid).id;
    expect(new Uuid(id).equals(new Uuid(id))).toBe(true);
  });
});
