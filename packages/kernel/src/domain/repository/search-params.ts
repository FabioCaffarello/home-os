import { ValueObject } from "../value-object";

export type SortDirection = "asc" | "desc";

export type SearchParamsConstructorProps<Filter = string> = {
  page?: number;
  per_page?: number;
  sort?: string | null;
  sort_dir?: SortDirection | null;
  filter?: Filter | null;
};

/**
 * Validated pagination and sorting input shared by repository contracts.
 *
 * Os setters normalizam entrada inválida em vez de lançar: página 0, `'fake'`
 * ou `{}` viram 1. É deliberado — esses valores chegam da borda (query string,
 * argumento de CLI) e um default previsível vale mais que um erro.
 */
export class SearchParams<Filter = string> extends ValueObject {
  protected _page!: number;
  protected _per_page = 15;
  protected _sort!: string | null;
  protected _sort_dir!: SortDirection | null;
  protected _filter!: Filter | null;

  constructor(props: SearchParamsConstructorProps<Filter> = {}) {
    super();
    this.page = props.page as number;
    this.per_page = props.per_page as number;
    this.sort = props.sort as string | null;
    this.sort_dir = props.sort_dir as SortDirection | null;
    this.filter = props.filter as Filter | null;
  }

  get page(): number {
    return this._page;
  }

  private set page(value: number) {
    let _page = +value;

    if (
      Number.isNaN(_page) ||
      _page <= 0 ||
      Number.parseInt(String(_page), 10) !== _page
    ) {
      _page = 1;
    }

    this._page = _page;
  }

  get per_page(): number {
    return this._per_page;
  }

  private set per_page(value: number) {
    let _per_page = (value as unknown) === true ? this._per_page : +value;

    if (
      Number.isNaN(_per_page) ||
      _per_page <= 0 ||
      Number.parseInt(String(_per_page), 10) !== _per_page
    ) {
      _per_page = this._per_page;
    }

    this._per_page = _per_page;
  }

  get sort(): string | null {
    return this._sort;
  }

  private set sort(value: string | null) {
    this._sort =
      value === null || value === undefined || (value as unknown) === ""
        ? null
        : `${value}`;
  }

  get sort_dir(): SortDirection | null {
    return this._sort_dir;
  }

  private set sort_dir(value: SortDirection | null) {
    if (!this.sort) {
      this._sort_dir = null;
      return;
    }
    const dir = `${value}`.toLowerCase();
    this._sort_dir = dir !== "asc" && dir !== "desc" ? "asc" : dir;
  }

  get filter(): Filter | null {
    return this._filter;
  }

  protected set filter(value: Filter | null) {
    this._filter =
      value === null || value === undefined || (value as unknown) === ""
        ? null
        : (`${value}` as unknown as Filter);
  }
}
