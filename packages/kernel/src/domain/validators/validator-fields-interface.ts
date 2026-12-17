import type { Notification } from "./notification";

export type FieldsErrors =
  | {
      [field: string]: string[];
    }
  | string;

/**
 * Contrato de validação de campos.
 *
 * Adaptadores concretos implementam este contrato fora da camada de domínio.
 */
export interface IValidatorFields {
  validate(
    notification: Notification,
    data: unknown,
    fields?: string[],
  ): boolean;
}
