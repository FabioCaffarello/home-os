export { PACKAGE_INFO } from "./package-info";
export type { PackageInfo } from "./package-info";

export { Entity } from "./domain/entity";
export { AggregateRoot } from "./domain/aggregate-root";
export { ValueObject } from "./domain/value-object";
export { InvalidUuidError, Uuid } from "./domain/value-objects/uuid.vo";
export { daysBetweenUtc, startOfUtcDay } from "./domain/calendar-day";
export { Either } from "./domain/either";
export { InvalidArgumentError } from "./domain/errors/invalid-argument.error";
export { NotFoundError } from "./domain/errors/not-found.error";
export {
  BaseValidationError,
  EntityValidationError,
  LoadEntityError,
  SearchValidationError,
  ValidationError,
} from "./domain/validators/validation.error";
export { assertEntityIsValid } from "./domain/validators/assert-entity-is-valid";
export { Notification } from "./domain/validators/notification";
export type {
  FieldsErrors,
  IValidatorFields,
} from "./domain/validators/validator-fields-interface";
export type {
  DomainEventHandler,
  IDomainEvent,
  IIntegrationEvent,
} from "./domain/events/domain-event.interface";
export { DomainEventMediator } from "./domain/events/domain-event-mediator";
export type { DomainEventDispatcher } from "./domain/events/domain-event-mediator";
export type {
  IRepository,
  ISearchableRepository,
} from "./domain/repository/repository-interface";
export { SearchParams } from "./domain/repository/search-params";
export type {
  SearchParamsConstructorProps,
  SortDirection,
} from "./domain/repository/search-params";
export { SearchResult } from "./domain/repository/search-result";
export type { IUnitOfWork } from "./domain/repository/unit-of-work.interface";
export {
  CURRENCIES,
  assertCurrency,
} from "./domain/value-objects/currency";
export type { Currency } from "./domain/value-objects/currency";
export { Decimal } from "./domain/value-objects/decimal";
export { Money } from "./domain/value-objects/money.vo";
export { Percentage } from "./domain/value-objects/percentage.vo";
export { Period } from "./domain/value-objects/period.vo";
export { PERIOD_KINDS } from "./domain/value-objects/period.vo";
export type { PeriodKind } from "./domain/value-objects/period.vo";
export { PeriodRange } from "./domain/value-objects/period-range.vo";
export { Ratio } from "./domain/value-objects/ratio.vo";
export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };
