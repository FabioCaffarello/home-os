import { describe, expect, it } from "vitest";

import { Entity } from "../../../../../src/shared/domain/entity";
import {
  BaseValidationError,
  EntityValidationError,
  SearchValidationError,
} from "../../../../../src/shared/domain/validators/validation.error";

import {
  brandDomainError,
  domainErrorPredicate,
} from "../../../../../src/shared/domain/errors/domain-error-brand";
import { InvalidArgumentError } from "../../../../../src/shared/domain/errors/invalid-argument.error";
import { NotFoundError } from "../../../../../src/shared/domain/errors/not-found.error";

class Fake extends Entity {
  get entity_id(): never {
    throw new Error("não usado");
  }
  toJSON(): object {
    return {};
  }
}

/**
 * Reencena a duplicação de módulo que o bundler do Next produz.
 *
 * Uma cópia da classe, com o mesmo formato e outra referência — que é
 * exatamente o que `apps/web` recebe quando consome os workspaces como fonte
 * via `transpilePackages`.
 */
class NotFoundErrorCopy extends Error {
  constructor() {
    super("cópia");
    this.name = "NotFoundError";
    brandDomainError(this, "NotFoundError");
  }
}

describe("marca de erro de domínio", () => {
  it("**`instanceof` reconhece o erro vindo de outra cópia do módulo**", () => {
    /*
     * Sem a marca, o `mapError` devolvia `UNEXPECTED` para um `NotFoundError`
     * legítimo, e um 404 saía como 500. Foi assim que apareceu: a primeira
     * página a resolver um registro inexistente respondeu 500 com `NotFoundError`
     * no log — o erro certo, recusado pela checagem que existia para reconhecê-lo.
     */
    expect(new NotFoundErrorCopy()).toBeInstanceOf(NotFoundError);
  });

  it("não reconhece erro sem marca, ainda que o nome coincida", () => {
    /*
     * Casar por `error.name` resolveria o caso acima e criaria outro: o Next
     * lança erros internos de navegação com nomes próprios, e um deles passaria
     * a ser lido como erro de domínio nosso. A marca só existe onde nós a pomos.
     */
    const impostor = new Error("não é nosso");
    impostor.name = "NotFoundError";

    expect(impostor).not.toBeInstanceOf(NotFoundError);
  });

  it("erros de domínio diferentes não se confundem", () => {
    expect(new InvalidArgumentError("x")).not.toBeInstanceOf(NotFoundError);
    expect(new NotFoundError("204554", Fake)).not.toBeInstanceOf(
      InvalidArgumentError,
    );
  });

  it("**a marca carrega a cadeia, e irmãs continuam distintas**", () => {
    /*
     * `Symbol.hasInstance` é herdado. Marcar só a base fazia
     * `SearchValidationError instanceof EntityValidationError` devolver `true` —
     * duas subclasses irmãs viravam a mesma coisa.
     */
    const search = new SearchValidationError([{ campo: ["erro"] }]);

    expect(search).toBeInstanceOf(BaseValidationError);
    expect(search).toBeInstanceOf(SearchValidationError);
    expect(search).not.toBeInstanceOf(EntityValidationError);
  });

  it("o predicado recusa o que não é objeto", () => {
    const isNotFound = domainErrorPredicate("NotFoundError");

    expect(isNotFound(null)).toBe(false);
    expect(isNotFound("NotFoundError")).toBe(false);
    expect(isNotFound(undefined)).toBe(false);
  });
});
