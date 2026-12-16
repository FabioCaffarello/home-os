import type { Notification } from "./notification";

export type FieldsErrors =
  | {
      [field: string]: string[];
    }
  | string;

/**
 * Contrato de validação de campos.
 *
 * A implementação é a `ZodValidatorFields` — o FC3 usa
 * `class-validator`, e nós trocamos a implementação preservando a interface
 * e o Notification Pattern. Ver ADR-0005.
 */
export interface IValidatorFields {
  validate(
    notification: Notification,
    data: unknown,
    fields?: string[],
  ): boolean;
}
