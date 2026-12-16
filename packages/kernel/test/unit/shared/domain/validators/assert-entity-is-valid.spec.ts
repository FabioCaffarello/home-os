import { describe, expect, it } from "vitest";
import { z } from "zod";

import { Entity } from "../../../../../src/shared/domain/entity";
import { assertEntityIsValid } from "../../../../../src/shared/domain/validators/assert-entity-is-valid";
import { EntityValidationError } from "../../../../../src/shared/domain/validators/validation.error";
import { ZodValidatorFields } from "../../../../../src/shared/domain/validators/zod-validator-fields";
import { freshUuid } from "../../../../uuid";

const attendanceValidator = new ZodValidatorFields(
  z.object({
    deputyId: z.string().min(4, "deputyId deve ter ao menos 4 caracteres"),
    sessions: z.number().int().positive("sessions deve ser positivo"),
  }),
);

/** Ensaio do padrão que os agregados de domínio vão seguir. */
class StubAttendance extends Entity {
  readonly entity_id = freshUuid();

  constructor(
    readonly deputyId: string,
    readonly sessions: number,
  ) {
    super();
    this.validate();
  }

  validate(fields?: string[]): boolean {
    return attendanceValidator.validate(this.notification, this, fields);
  }

  toJSON(): unknown {
    return { deputyId: this.deputyId, sessions: this.sessions };
  }
}

describe("assertEntityIsValid", () => {
  it("não faz nada quando o agregado é válido", () => {
    expect(() =>
      assertEntityIsValid(new StubAttendance("204554", 100)),
    ).not.toThrow();
  });

  it("lança EntityValidationError com os erros acumulados", () => {
    const invalid = new StubAttendance("20", -1);

    expect(() => assertEntityIsValid(invalid)).toThrow(EntityValidationError);

    try {
      assertEntityIsValid(invalid);
      expect.unreachable("deveria ter lançado");
    } catch (error) {
      // Todos os problemas de uma vez — é o ponto do Notification Pattern.
      expect((error as EntityValidationError).error).toStrictEqual([
        { deputyId: ["deputyId deve ter ao menos 4 caracteres"] },
        { sessions: ["sessions deve ser positivo"] },
      ]);
    }
  });

  it("o agregado valida um subconjunto de campos", () => {
    const attendance = new StubAttendance("204554", 100);
    attendance.notification.errors.clear();

    expect(attendance.validate(["deputyId"])).toBe(true);
  });
});
