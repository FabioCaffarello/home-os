import { InvalidArgumentError } from "../errors/invalid-argument.error";

/**
 * Moedas suportadas.
 *
 * `BRL` e `USD` foram herdados do projeto de origem; para diligência no Brasil,
 * `BRL` é o caso comum. Acrescentar uma moeda é acrescentar aqui.
 */
export const CURRENCIES = ["BRL", "USD"] as const;

export type Currency = (typeof CURRENCIES)[number];

export function assertCurrency(value: string): asserts value is Currency {
  if (!(CURRENCIES as readonly string[]).includes(value)) {
    throw new InvalidArgumentError(
      `Unknown currency: ${value}. Supported: ${CURRENCIES.join(", ")}.`,
    );
  }
}
