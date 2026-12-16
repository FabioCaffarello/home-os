import { describe, expect, it } from "vitest";

import { Notification } from "../../../../../src/shared/domain/validators/notification";

/**
 * O FC3 não tem spec para o `Notification`, mas ele é o caminho por onde toda
 * mensagem de validação do domínio passa — a meta de cobertura do kernel é 95%.
 */
describe("Notification", () => {
  it("começa sem erros", () => {
    const notification = new Notification();

    expect(notification.hasErrors()).toBe(false);
    expect(notification.toJSON()).toStrictEqual([]);
  });

  it("acumula erros por campo", () => {
    const notification = new Notification();

    notification.addError("é obrigatório", "deputyId");
    notification.addError("deve ter 6 dígitos", "deputyId");

    expect(notification.toJSON()).toStrictEqual([
      { deputyId: ["é obrigatório", "deve ter 6 dígitos"] },
    ]);
  });

  it("não duplica a mesma mensagem no mesmo campo", () => {
    const notification = new Notification();

    notification.addError("é obrigatório", "deputyId");
    notification.addError("é obrigatório", "deputyId");

    expect(notification.toJSON()).toStrictEqual([
      { deputyId: ["é obrigatório"] },
    ]);
  });

  it("aceita erro sem campo", () => {
    const notification = new Notification();

    notification.addError("falha genérica");

    expect(notification.toJSON()).toStrictEqual(["falha genérica"]);
  });

  it("setError substitui as mensagens do campo", () => {
    const notification = new Notification();

    notification.addError("antiga", "deputyId");
    notification.setError("nova", "deputyId");

    expect(notification.toJSON()).toStrictEqual([{ deputyId: ["nova"] }]);
  });

  it("setError aceita lista, com e sem campo", () => {
    const withField = new Notification();
    withField.setError(["a", "b"], "deputyId");
    expect(withField.toJSON()).toStrictEqual([{ deputyId: ["a", "b"] }]);

    const withoutField = new Notification();
    withoutField.setError(["a", "b"]);
    expect(withoutField.toJSON()).toStrictEqual(["a", "b"]);
  });

  it("copia erros com campo", () => {
    const source = new Notification();
    source.addError("é obrigatório", "deputyId");

    const target = new Notification();
    target.copyErrors(source);

    expect(target.toJSON()).toStrictEqual([{ deputyId: ["é obrigatório"] }]);
  });

  /**
   * Comportamento herdado do FC3, documentado aqui porque surpreende:
   * `copyErrors` percorre o Map como `(value, field)`, e num erro sem campo o
   * Map guarda `chave === valor === mensagem`. O `setError` então trata a
   * mensagem como nome de campo, e o erro solto vira `{ msg: [msg] }`.
   *
   * Mantido idêntico ao original — mudar semântica do kernel sem um chamador
   * que justifique é o tipo de divergência que cobra caro depois. Revisitar
   * quando `copyErrors` ganhar o primeiro uso real.
   */
  it("erro sem campo muda de forma ao ser copiado (quirk do FC3)", () => {
    const source = new Notification();
    source.addError("falha genérica");

    const target = new Notification();
    target.copyErrors(source);

    expect(source.toJSON()).toStrictEqual(["falha genérica"]);
    expect(target.toJSON()).toStrictEqual([
      { "falha genérica": ["falha genérica"] },
    ]);
  });
});
