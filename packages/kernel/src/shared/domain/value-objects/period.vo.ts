import { InvalidArgumentError } from "../errors/invalid-argument.error";
import { ValueObject } from "../value-object";

/**
 * As formas de período.
 *
 * Array e não união de literais soltos: o `CHECK` das tabelas que guardam
 * período deve ser gerado a partir desta lista, e uma segunda lista das mesmas
 * strings divergiria no primeiro acréscimo.
 */
export const PERIOD_KINDS = ["FY", "Q", "M", "TTM", "SPOT"] as const;

export type PeriodKind = (typeof PERIOD_KINDS)[number];

const FY_KEY = /^(\d{4})$/;
const QUARTER_KEY = /^(\d{4})-Q([1-4])$/;
const MONTH_KEY = /^(\d{4})-(0[1-9]|1[0-2])$/;
const TTM_KEY = /^TTM@(\d{4}-\d{2}-\d{2})$/;
const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

const MIN_YEAR = 1900;
const MAX_YEAR = 2200;

/**
 * Período de referência de um fato.
 *
 * Cinco formas, porque **as fontes declaram cinco cadências**: exercício anual,
 * trimestre, **mês**, últimos doze meses e leitura pontual numa data.
 *
 * O mês não estava entre as formas originais. No projeto de origem, a primeira
 * coleta real de uma série mensal mostrou que, sem a forma, o normalizador
 * recusava a janela e **centenas de observações válidas desapareciam** por
 * vocabulário estreito demais. Despesas de gabinete, por exemplo, são
 * publicadas por mês.
 *
 * `M` é a mesma ideia de `FY` e `Q` numa cadência mais fina: diz **qual janela**,
 * não que tipo de grandeza. Se o valor é estoque (patrimônio declarado no fim do
 * período) ou fluxo (despesas do mês) é propriedade da métrica, não do período —
 * exatamente como já acontece em `FY`, onde o total de doações recebidas é fluxo
 * e o patrimônio declarado é estoque.
 *
 * A ordenação é total e atravessa as formas, comparando a **data de fim** de
 * cada período. É o que permite ordenar uma série mista sem tratar caso a caso.
 *
 * Ano fiscal é assumido igual ao calendário — verdadeiro para o exercício
 * público brasileiro. Se alguma fonte divergir, é aqui que muda.
 */
export class Period extends ValueObject {
  private constructor(
    readonly kind: PeriodKind,
    readonly key: string,
    private readonly endsAt: Date,
  ) {
    super();
  }

  static fy(year: number): Period {
    assertYear(year);
    return new Period("FY", String(year), utc(year, 12, 31));
  }

  /**
   * Um mês civil. `2017-02` é fevereiro de 2017 inteiro.
   *
   * Chave `YYYY-MM`, que ordena lexicograficamente na ordem cronológica e não
   * colide com `YYYY` (exercício) nem com `YYYY-MM-DD` (leitura pontual).
   */
  static month(year: number, month: number): Period {
    assertYear(year);
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      throw new InvalidArgumentError(`Month must be 1–12, received: ${month}`);
    }
    return new Period(
      "M",
      `${year}-${String(month).padStart(2, "0")}`,
      utc(year, month, daysInMonth(year, month)),
    );
  }

  static quarter(year: number, quarter: number): Period {
    assertYear(year);
    if (!Number.isInteger(quarter) || quarter < 1 || quarter > 4) {
      throw new InvalidArgumentError(
        `Quarter must be 1–4, received: ${quarter}`,
      );
    }
    const lastMonth = quarter * 3;
    return new Period(
      "Q",
      `${year}-Q${quarter}`,
      utc(year, lastMonth, daysInMonth(year, lastMonth)),
    );
  }

  static ttm(asOf: Date): Period {
    const iso = assertDate(asOf);
    return new Period("TTM", `TTM@${iso}`, endOfDay(asOf));
  }

  static spot(date: Date): Period {
    const iso = assertDate(date);
    return new Period("SPOT", iso, endOfDay(date));
  }

  static parse(key: string): Period {
    const fy = FY_KEY.exec(key);
    if (fy) return Period.fy(Number(fy[1]));

    const quarter = QUARTER_KEY.exec(key);
    if (quarter) return Period.quarter(Number(quarter[1]), Number(quarter[2]));

    const month = MONTH_KEY.exec(key);
    if (month) return Period.month(Number(month[1]), Number(month[2]));

    const ttm = TTM_KEY.exec(key);
    if (ttm) return Period.ttm(new Date(`${ttm[1]}T00:00:00.000Z`));

    if (DATE_KEY.test(key))
      return Period.spot(new Date(`${key}T00:00:00.000Z`));

    throw new InvalidArgumentError(
      `Unrecognised period key: ${key}. ` +
        `Expected '2024', '2024-Q3', '2024-09', 'TTM@2024-09-30' or '2024-09-30'.`,
    );
  }

  /** Fim do período — o eixo comum que torna formas diferentes comparáveis. */
  endDate(): Date {
    return new Date(this.endsAt.getTime());
  }

  compare(other: Period): number {
    return this.endsAt.getTime() - other.endsAt.getTime();
  }

  isBefore(other: Period): boolean {
    return this.compare(other) < 0;
  }

  isAfter(other: Period): boolean {
    return this.compare(other) > 0;
  }

  override equals(other: Period): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor.name !== this.constructor.name) return false;
    return this.kind === other.kind && this.key === other.key;
  }

  override toString(): string {
    return this.key;
  }

  toJSON(): { kind: PeriodKind; key: string } {
    return { kind: this.kind, key: this.key };
  }
}

function assertYear(year: number): void {
  if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
    throw new InvalidArgumentError(
      `Year must be an integer between ${MIN_YEAR} and ${MAX_YEAR}, received: ${year}`,
    );
  }
}

/** Valida e devolve o dia em ISO, para compor a chave. */
function assertDate(date: Date): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new InvalidArgumentError(`Invalid date: ${String(date)}`);
  }
  return date.toISOString().slice(0, 10);
}

function utc(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));
}

function endOfDay(date: Date): Date {
  return new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate(),
      23,
      59,
      59,
      999,
    ),
  );
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
