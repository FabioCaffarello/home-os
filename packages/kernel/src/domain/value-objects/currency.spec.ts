import { describe, expect, it } from "vitest";

import { InvalidArgumentError } from "../errors/invalid-argument.error";
import { assertCurrency, CURRENCIES } from "./currency";

describe("Currency", () => {
  it.each(CURRENCIES)("aceita %s", (currency) => {
    expect(() => assertCurrency(currency)).not.toThrow();
  });

  it.each(["EUR", "brl", ""])("recusa %p", (currency) => {
    expect(() => assertCurrency(currency)).toThrow(InvalidArgumentError);
  });

  it("a mensagem lista as moedas suportadas", () => {
    expect(() => assertCurrency("EUR")).toThrow(/Supported: BRL, USD/);
  });
});
