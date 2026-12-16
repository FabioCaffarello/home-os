import { Uuid } from "../src/shared/domain/value-objects/uuid.vo";

let sequence = 0;

export function freshUuid(): Uuid {
  sequence += 1;
  const suffix = sequence.toString(16).padStart(12, "0");
  return new Uuid(`00000000-0000-4000-8000-${suffix}`);
}
