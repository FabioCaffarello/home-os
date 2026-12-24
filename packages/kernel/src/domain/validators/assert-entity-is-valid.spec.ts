import { describe, expect, it } from "vitest";
import { z } from "zod";
import { sequentialUuidGenerator } from "../../../test/support/sequential-uuid";
import { ZodValidatorFields } from "../../infra/validators/zod-validator-fields";
import { Entity } from "../entity";
import { Uuid } from "../value-objects/uuid.vo";
import { assertEntityIsValid } from "./assert-entity-is-valid";
import { EntityValidationError } from "./validation.error";

const nextUuid = sequentialUuidGenerator();

const attendanceValidator = new ZodValidatorFields(
  z.object({
    deputyId: z.string().min(4, "deputyId deve ter ao menos 4 caracteres"),
    sessions: z.number().int().positive("sessions deve ser positivo"),
  }),
);

/** Ensaio do padrão que os agregados de domínio vão seguir. */
class StubAttendance extends Entity<Uuid> {
  constructor(
    readonly deputyId: string,
    readonly sessions: number,
  ) {
    super(Uuid.generate(nextUuid));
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
