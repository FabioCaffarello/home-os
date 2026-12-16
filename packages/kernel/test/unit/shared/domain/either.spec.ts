import { describe, expect, it } from "vitest";

import { Either } from "../../../../src/shared/domain/either";

describe("Either", () => {
  it("ok carrega o valor e nenhum erro", () => {
    const either = Either.ok(42);

    expect(either.isOk()).toBe(true);
    expect(either.isFail()).toBe(false);
    expect(either.ok).toBe(42);
    expect(either.error).toBeNull();
  });

  it("fail carrega o erro e nenhum valor", () => {
    const error = new Error("boom");
    const either = Either.fail(error);

    expect(either.isFail()).toBe(true);
    expect(either.isOk()).toBe(false);
    expect(either.error).toBe(error);
    expect(either.ok).toBeNull();
  });

  it("ok(null) continua sendo sucesso", () => {
    // O discriminante é o erro, não o valor — sucesso com valor nulo é legítimo.
    expect(Either.ok(null).isOk()).toBe(true);
  });

  describe("map", () => {
    it("transforma o valor de sucesso", () => {
      expect(Either.ok(2).map((value) => value * 3).ok).toBe(6);
    });

    it("não executa sobre falha", () => {
      const error = new Error("boom");
      let called = false;

      const result = Either.fail<Error, number>(error).map((value) => {
        called = true;
        return value;
      });

      expect(called).toBe(false);
      expect(result.error).toBe(error);
    });
  });

  describe("chain", () => {
    it("encadeia outra operação que pode falhar", () => {
      const result = Either.ok(2).chain((value) => Either.ok(value + 1));
      expect(result.ok).toBe(3);
    });

    it("propaga a falha do encadeado", () => {
      const error = new Error("boom");
      const result = Either.ok(2).chain(() => Either.fail(error));

      expect(result.isFail()).toBe(true);
      expect(result.error).toBe(error);
    });

    it("não executa sobre falha", () => {
      const error = new Error("boom");
      let called = false;

      Either.fail<Error, number>(error).chain((value) => {
        called = true;
        return Either.ok(value);
      });

      expect(called).toBe(false);
    });
  });

  describe("safe", () => {
    it("captura o retorno como sucesso", () => {
      expect(Either.safe(() => 1).ok).toBe(1);
    });

    it("captura a exceção como falha", () => {
      const result = Either.safe(() => {
        throw new Error("boom");
      });

      expect(result.isFail()).toBe(true);
      expect((result.error as Error).message).toBe("boom");
    });
  });

  it("é destruturável como [ok, error]", () => {
    const [value, error] = Either.ok(1);
    expect(value).toBe(1);
    expect(error).toBeNull();

    expect(Either.ok(1).asArray()).toStrictEqual([1, null]);
  });
});
