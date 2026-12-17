import { describe, expect, it } from "vitest";

import { Notification } from "./notification";

/** Notification is the shared contract for entity validation feedback. */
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

  it("preserva erros sem campo ao copiar", () => {
    const source = new Notification();
    source.addError("falha genérica");

    const target = new Notification();
    target.copyErrors(source);

    expect(source.toJSON()).toStrictEqual(["falha genérica"]);
    expect(target.toJSON()).toStrictEqual(["falha genérica"]);
  });
});
