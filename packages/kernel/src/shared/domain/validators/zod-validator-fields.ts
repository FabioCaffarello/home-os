import type { ZodObject, ZodRawShape } from "zod";

import { InvalidArgumentError } from "../errors/invalid-argument.error";
import type { Notification } from "./notification";
import type { IValidatorFields } from "./validator-fields-interface";

/**
 * Implementação de `IValidatorFields` sobre Zod.
 *
 * O FC3 usa `class-validator` com decorators; nós trocamos a implementação e
 * preservamos a interface e o Notification Pattern — ver ADR-0005. O agregado
 * continua acumulando erros em vez de lançar no primeiro problema.
 *
 * ```ts
 * const validator = new ZodValidatorFields(
 *   z.object({ deputyId: z.string().min(4), amount: z.number().positive() }),
 * );
 * validator.validate(entity.notification, entity);
 * ```
 */
export class ZodValidatorFields<Shape extends ZodRawShape = ZodRawShape>
  implements IValidatorFields
{
  constructor(protected readonly schema: ZodObject<Shape>) {}

  validate(
    notification: Notification,
    data: unknown,
    fields?: string[],
  ): boolean {
    const schema = fields?.length ? this.pick(fields) : this.schema;
    const result = schema.safeParse(data);

    if (result.success) {
      return true;
    }

    for (const issue of result.error.issues) {
      notification.addError(issue.message, formatPath(issue.path));
    }

    return false;
  }

  /**
   * Valida apenas um subconjunto de campos — o equivalente aos `groups` do
   * `class-validator`.
   *
   * Campo inexistente lança em vez de ser ignorado: `validate(n, data,
   * ['deputyIdd'])` silenciosamente não validaria nada e retornaria `true`,
   * que é a pior falha possível numa camada de validação.
   *
   * Schema com regra entre campos (`refine`/`superRefine`) não admite validação
   * parcial — o Zod recusa o `pick`, e com razão: não dá para checar
   * `low ≤ high` olhando só para `low`. Aqui isso vira erro de domínio em vez
   * de vazar a exceção da biblioteca.
   */
  private pick(fields: string[]): ZodObject<ZodRawShape> {
    const shape: ZodRawShape = this.schema.shape;
    const unknownFields = fields.filter((field) => !(field in shape));

    if (unknownFields.length > 0) {
      throw new InvalidArgumentError(
        `Unknown validation fields: ${unknownFields.join(", ")}. ` +
          `Available: ${Object.keys(shape).join(", ")}.`,
      );
    }

    const mask = Object.fromEntries(fields.map((field) => [field, true]));

    try {
      return this.schema.pick(
        mask as never,
      ) as unknown as ZodObject<ZodRawShape>;
    } catch (error) {
      throw new InvalidArgumentError(
        "Partial validation is not supported on schemas with cross-field rules. " +
          `Validate the whole schema instead. (${
            error instanceof Error ? error.message : String(error)
          })`,
      );
    }
  }
}

/**
 * Caminho do Zod no formato usado como chave no `Notification`.
 *
 * `['deputy', 'expenses', 0, 'supplier']` → `'deputy.expenses[0].supplier'`.
 * Caminho vazio (erro na raiz, tipicamente um `refine` sobre o objeto inteiro)
 * devolve `undefined`, e o erro entra sem campo.
 */
export function formatPath(path: readonly PropertyKey[]): string | undefined {
  if (path.length === 0) {
    return undefined;
  }

  return path.reduce<string>((acc, part) => {
    if (typeof part === "number") {
      return `${acc}[${part}]`;
    }
    return acc.length > 0 ? `${acc}.${String(part)}` : String(part);
  }, "");
}
