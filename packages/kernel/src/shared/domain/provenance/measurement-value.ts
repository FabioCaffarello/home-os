import { InvalidArgumentError } from "../errors/invalid-argument.error";
import { Decimal } from "../value-objects/decimal";
import { Money } from "../value-objects/money.vo";
import { Percentage } from "../value-objects/percentage.vo";
import { Ratio } from "../value-objects/ratio.vo";
import type { Currency } from "../value-objects/currency";

import type { MeasurementValue, Unit } from "./unit";

/**
 * Constrói o Value Object que a unidade exige, a partir de uma string.
 *
 * **Mora em `shared` de propósito.** Mais de um contexto precisa da mesma regra
 * — quem normaliza o dado coletado e quem reconstrói uma `Measurement`
 * congelada num resultado —, e a regra `contexto-nao-atravessa-contexto` proíbe
 * que um importe do outro. Duas cópias do mapa unidade → VO seriam duas
 * respostas para "o que é um PERCENT", livres de divergir — e a que divergisse
 * produziria um número que continua parecendo certo.
 *
 * **A string entra como string.** Fontes que publicam o valor como texto são
 * sorte que não se desperdiça: casa direto com `Money` sobre decimal e com a
 * proibição de `REAL` no banco. Passar por `Number` no caminho seria introduzir
 * o erro de ponto flutuante exatamente no ponto em que o sistema promete não
 * tê-lo.
 *
 * **`PERCENT` recebe o número como a fonte o escreve — em pontos percentuais.**
 * Uma fonte manda `"15.05"` para 15,05% de comparecimento, e
 * `Percentage.fromPercent` é o construtor certo. O banco guarda a fração
 * (`"0.1505"`), e é o VO que faz essa tradução: quem chama nunca escolhe entre as
 * duas representações, o que é o que impede um 1505% em produção.
 */
export function measurementValue(
  unit: Unit,
  raw: string,
  currency: Currency | null,
): MeasurementValue {
  switch (unit) {
    case "MONEY":
      if (currency === null) {
        throw new InvalidArgumentError(
          `a MONEY measurement requires a currency; the source gave none for value ${raw}`,
        );
      }
      return Money.of(raw, currency);
    case "PERCENT":
      return Percentage.fromPercent(raw);
    case "RATIO":
    case "X_TIMES":
      return Ratio.of(raw);
    case "COUNT":
    case "YEARS":
      return new Decimal(raw);
  }
}
