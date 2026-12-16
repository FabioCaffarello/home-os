import DecimalLight from "decimal.js-light";

import { InvalidArgumentError } from "../errors/invalid-argument.error";

/**
 * Aritmética decimal do domínio.
 *
 * `REAL`/`number` é IEEE-754: `0.1 + 0.2 !== 0.3`. Num sistema que soma
 * milhares de lançamentos de despesa e compara totais declarados com totais
 * apurados, erro de arredondamento acumulado não é detalhe — é uma divergência
 * que não existe virando achado. Por isso o banco guarda decimal como `TEXT`,
 * nunca `REAL`. Ver ADR-0006.
 *
 * Config isolada por `clone()`: mudar a config global do pacote afetaria
 * qualquer outro consumidor no processo.
 *
 * - `precision: 28` — folga confortável sobre os ~15 dígitos significativos de
 *   um double, com espaço para acumulação em séries longas.
 * - `ROUND_HALF_UP` — convenção usual no Brasil para valores monetários.
 * - `toExpNeg/toExpPos` largos — nenhuma magnitude monetária real vira
 *   notação exponencial ao ser serializada para o banco.
 */
export const Decimal = DecimalLight.clone({
  precision: 28,
  rounding: DecimalLight.ROUND_HALF_UP,
  toExpNeg: -30,
  toExpPos: 30,
});

export type Decimal = InstanceType<typeof Decimal>;

/** String é a entrada preferida: preserva exatamente o que foi escrito. */
export type DecimalInput = string | number | Decimal;

/**
 * Converte para `Decimal`, recusando o que não é número finito.
 *
 * O `decimal.js-light` já rejeita `NaN` e `Infinity`; aqui a exceção vira
 * `InvalidArgumentError` para não vazar o erro da biblioteca no domínio.
 */
export function toDecimal(value: DecimalInput, context = "value"): Decimal {
  try {
    return new Decimal(value as string);
  } catch {
    throw new InvalidArgumentError(
      `${context} must be a finite decimal, received: ${String(value)}`,
    );
  }
}

/**
 * Forma canônica para persistência: notação decimal, sem expoente, sem padding.
 *
 * `12.3400` entra e sai como `12.34`; a igualdade no banco é a igualdade
 * numérica.
 */
export function toCanonicalString(value: Decimal): string {
  return value.toFixed();
}
