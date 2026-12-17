import { InvalidArgumentError } from "../errors/invalid-argument.error";

/** Currency codes currently supported by the shared money value object. */
export const CURRENCIES = ["BRL", "USD"] as const;

export type Currency = (typeof CURRENCIES)[number];

export function assertCurrency(value: string): asserts value is Currency {
  if (!(CURRENCIES as readonly string[]).includes(value)) {
    throw new InvalidArgumentError(
      `Unknown currency: ${value}. Supported: ${CURRENCIES.join(", ")}.`,
    );
  }
}
