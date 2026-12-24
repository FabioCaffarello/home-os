import { ValueObject } from "../value-object";

/** UUID format including the nil UUID. */
const UUID_PATTERN =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000)$/i;

/**
 * UUID value object. ID generation belongs to the runtime adapter and is
 * supplied explicitly so this package does not depend on Node or Web APIs.
 */
export class Uuid extends ValueObject {
  readonly id: string;

  constructor(id: string) {
    super();
    this.id = id;
    this.validate();
    Object.freeze(this);
  }

  static generate(createId: () => string): Uuid {
    return new Uuid(createId());
  }

  private validate(): void {
    if (!UUID_PATTERN.test(this.id)) throw new InvalidUuidError();
  }

  override toString(): string {
    return this.id;
  }
}

export class InvalidUuidError extends Error {
  constructor(message?: string) {
    super(message ?? "ID must be a valid UUID");
    this.name = "InvalidUuidError";
  }
}
