import { InvalidArgumentError } from "../errors/invalid-argument.error";
import { Decimal } from "../value-objects/decimal";
import { Money } from "../value-objects/money.vo";
import { Percentage } from "../value-objects/percentage.vo";
import { Ratio } from "../value-objects/ratio.vo";

/**
 * Dimensão de uma medida.
 *
 * Não inclui a moeda: para `MONEY`, quem a carrega é o próprio `Money`.
 * Duplicar a moeda aqui criaria duas fontes de verdade que podem divergir —
 * e o banco já as guarda em colunas separadas (`unit` e `currency`).
 */
export const UNITS = [
  "MONEY",
  "PERCENT",
  "RATIO",
  "X_TIMES",
  "COUNT",
  "YEARS",
] as const;

export type Unit = (typeof UNITS)[number];

export type MeasurementValue = Money | Percentage | Ratio | Decimal;

const EXPECTED_TYPE: Readonly<Record<Unit, string>> = {
  MONEY: "Money",
  PERCENT: "Percentage",
  RATIO: "Ratio",
  X_TIMES: "Ratio",
  COUNT: "Decimal",
  YEARS: "Decimal",
};

/**
 * Garante que o valor combina com a unidade declarada.
 *
 * Impede o caso em que alguém guarda um `Ratio` de `0.18` sob a unidade
 * `PERCENT` e a tela passa a exibir 0,18% no lugar de 18%.
 */
export function assertValueMatchesUnit(
  value: MeasurementValue,
  unit: Unit,
): void {
  if (!(UNITS as readonly string[]).includes(unit)) {
    throw new InvalidArgumentError(
      `Unknown unit: ${unit}. Expected: ${UNITS.join(", ")}.`,
    );
  }

  const matches =
    (unit === "MONEY" && value instanceof Money) ||
    (unit === "PERCENT" && value instanceof Percentage) ||
    ((unit === "RATIO" || unit === "X_TIMES") && value instanceof Ratio) ||
    ((unit === "COUNT" || unit === "YEARS") && value instanceof Decimal);

  if (!matches) {
    throw new InvalidArgumentError(
      `Unit ${unit} expects a ${EXPECTED_TYPE[unit]}, received: ${value?.constructor?.name ?? String(value)}`,
    );
  }
}
