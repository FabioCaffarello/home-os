/** Persisted data could not be reconstituted as a valid domain model. */
export class PersistedStateError extends Error {
  constructor(model: string, options?: ErrorOptions) {
    super(`Persisted ${model} state is invalid`, options);
    this.name = "PersistedStateError";
  }
}
