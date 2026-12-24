/** Per-test clock; each read returns a fresh Date so callers cannot change it. */
export class ControlledClock {
  private instantMs: number;

  constructor(initialInstant: Date) {
    this.assertValid(initialInstant);
    this.instantMs = initialInstant.getTime();
  }

  readonly now = (): Date => new Date(this.instantMs);

  set(instant: Date): Date {
    this.assertValid(instant);
    this.instantMs = instant.getTime();
    return this.now();
  }

  advanceBy(milliseconds: number): Date {
    if (!Number.isFinite(milliseconds)) {
      throw new RangeError("Clock advance must be a finite number");
    }
    const nextInstantMs = this.instantMs + milliseconds;
    if (!Number.isFinite(new Date(nextInstantMs).getTime())) {
      throw new RangeError("Clock advance produced an invalid instant");
    }
    this.instantMs = nextInstantMs;
    return this.now();
  }

  private assertValid(instant: Date): void {
    if (!Number.isFinite(instant.getTime())) {
      throw new RangeError("Clock instant must be a valid date");
    }
  }
}
