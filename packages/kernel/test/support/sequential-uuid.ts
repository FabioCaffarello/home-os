/** Returns a per-instance UUID v4-shaped sequence with no random/global state. */
export function sequentialUuidGenerator(startAt = 1): () => string {
  if (
    !Number.isSafeInteger(startAt) ||
    startAt < 0 ||
    startAt > 0xffffffffffff
  ) {
    throw new RangeError(
      "UUID sequence start must fit its 12-hex-digit suffix",
    );
  }

  let next = startAt;
  return () => {
    if (next > 0xffffffffffff) {
      throw new RangeError("UUID sequence exhausted");
    }
    const suffix = next.toString(16).padStart(12, "0");
    next += 1;
    return `00000000-0000-4000-8000-${suffix}`;
  };
}
