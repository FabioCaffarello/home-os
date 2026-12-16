import { describe, expect, it } from "vitest";
import { z } from "zod";

import { InvalidArgumentError } from "../../../../../src/shared/domain/errors/invalid-argument.error";
import { Notification } from "../../../../../src/shared/domain/validators/notification";
import {
  formatPath,
  ZodValidatorFields,
} from "../../../../../src/shared/domain/validators/zod-validator-fields";

const expenseSchema = z.object({
  deputyId: z.string().min(4, "deputyId deve ter ao menos 4 caracteres"),
  amount: z.number().positive("amount deve ser positivo"),
});

function validator() {
  return new ZodValidatorFields(expenseSchema);
}

describe("ZodValidatorFields", () => {
  it("aceita dado válido sem tocar na notificação", () => {
    const notification = new Notification();

    const valid = validator().validate(notification, {
      deputyId: "204554",
      amount: 1234.56,
    });

    expect(valid).toBe(true);
    expect(notification.hasErrors()).toBe(false);
  });

  it("acumula todos os erros de uma vez, por campo", () => {
    const notification = new Notification();

    const valid = validator().validate(notification, {
      deputyId: "20",
      amount: -1,
    });

    expect(valid).toBe(false);
    expect(notification.toJSON()).toStrictEqual([
      { deputyId: ["deputyId deve ter ao menos 4 caracteres"] },
      { amount: ["amount deve ser positivo"] },
    ]);
  });

  it("acumula várias mensagens no mesmo campo", () => {
    const schema = z.object({
      deputyId: z
        .string()
        .min(4, "mínimo 4")
        .regex(/^\d+$/, "formato inválido"),
    });
    const notification = new Notification();

    new ZodValidatorFields(schema).validate(notification, { deputyId: "we" });

    expect(notification.toJSON()).toStrictEqual([
      { deputyId: ["mínimo 4", "formato inválido"] },
    ]);
  });

  it("registra campo ausente", () => {
    const notification = new Notification();

    validator().validate(notification, { amount: 10 });

    expect(notification.errors.has("deputyId")).toBe(true);
  });

  describe("regra entre campos", () => {
    const rangeSchema = z
      .object({ low: z.number(), high: z.number() })
      .refine((range) => range.low <= range.high, "low deve ser ≤ high");

    it("erro na raiz entra sem campo", () => {
      const notification = new Notification();

      const valid = new ZodValidatorFields(rangeSchema).validate(notification, {
        low: 5,
        high: 1,
      });

      expect(valid).toBe(false);
      // Sem campo: a regra é sobre o objeto, não sobre `low` nem sobre `high`.
      expect(notification.toJSON()).toStrictEqual(["low deve ser ≤ high"]);
    });

    it("aceita quando a regra é satisfeita", () => {
      const notification = new Notification();

      expect(
        new ZodValidatorFields(rangeSchema).validate(notification, {
          low: 1,
          high: 5,
        }),
      ).toBe(true);
    });

    /**
     * O Zod recusa `pick` sobre schema com refinement, e com razão: não dá para
     * checar `low ≤ high` olhando só para `low`. O que importa aqui é que a
     * recusa chegue como erro de domínio, e não como exceção crua da biblioteca.
     */
    it("validação parcial é recusada, com erro de domínio", () => {
      expect(() =>
        new ZodValidatorFields(rangeSchema).validate(
          new Notification(),
          { low: 5, high: 1 },
          ["low"],
        ),
      ).toThrow(InvalidArgumentError);

      expect(() =>
        new ZodValidatorFields(rangeSchema).validate(
          new Notification(),
          { low: 5, high: 1 },
          ["low"],
        ),
      ).toThrow(
        /Partial validation is not supported on schemas with cross-field rules/,
      );
    });
  });

  describe("validação parcial por campos", () => {
    it("valida apenas os campos pedidos", () => {
      const notification = new Notification();

      const valid = validator().validate(
        notification,
        { deputyId: "204554", amount: -1 },
        ["deputyId"],
      );

      expect(valid).toBe(true);
      expect(notification.hasErrors()).toBe(false);
    });

    it("reprova quando o campo pedido é inválido", () => {
      const notification = new Notification();

      const valid = validator().validate(notification, { deputyId: "20" }, [
        "deputyId",
      ]);

      expect(valid).toBe(false);
      expect(notification.toJSON()).toStrictEqual([
        { deputyId: ["deputyId deve ter ao menos 4 caracteres"] },
      ]);
    });

    it("lista vazia valida o schema inteiro", () => {
      const notification = new Notification();

      validator().validate(notification, { deputyId: "20", amount: -1 }, []);

      expect(notification.errors.size).toBe(2);
    });

    it("lança em campo inexistente em vez de aprovar silenciosamente", () => {
      const notification = new Notification();

      expect(() =>
        validator().validate(notification, { deputyId: "20" }, ["deputyIdd"]),
      ).toThrow(InvalidArgumentError);
    });

    it("a mensagem do erro nomeia o campo errado e os disponíveis", () => {
      expect(() =>
        validator().validate(new Notification(), {}, ["deputyIdd", "valor"]),
      ).toThrow(
        /Unknown validation fields: deputyIdd, valor.*deputyId, amount/s,
      );
    });
  });

  it("valida uma instância de classe, não só objeto literal", () => {
    class Expense {
      constructor(
        readonly deputyId: string,
        readonly amount: number,
      ) {}
      get derived(): string {
        return this.deputyId.toLowerCase();
      }
    }
    const notification = new Notification();

    expect(validator().validate(notification, new Expense("204554", 1))).toBe(
      true,
    );
  });
});

describe("formatPath", () => {
  it.each([
    { path: [], expected: undefined },
    { path: ["deputyId"], expected: "deputyId" },
    { path: ["owner", "name"], expected: "owner.name" },
    { path: ["expenses", 0], expected: "expenses[0]" },
    {
      path: ["deputy", "expenses", 0, "supplier"],
      expected: "deputy.expenses[0].supplier",
    },
    { path: [0], expected: "[0]" },
  ])("$path → $expected", ({ path, expected }) => {
    expect(formatPath(path)).toBe(expected);
  });
});
