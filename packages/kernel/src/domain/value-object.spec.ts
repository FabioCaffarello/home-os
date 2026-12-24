import { describe, expect, test } from "vitest";

import { ValueObject } from "./value-object";

class StringValueObject extends ValueObject {
  constructor(readonly value: string) {
    super();
  }
}

class ComplexValueObject extends ValueObject {
  constructor(
    readonly prop1: string,
    readonly prop2: number,
  ) {
    super();
  }
}

class StructuredValueObject extends ValueObject {
  constructor(readonly value: unknown) {
    super();
  }
}

class OtherStringValueObject extends ValueObject {
  constructor(readonly value: string) {
    super();
  }
}

describe("ValueObject", () => {
  test("iguais quando o conteúdo é igual", () => {
    expect(
      new StringValueObject("test").equals(new StringValueObject("test")),
    ).toBe(true);

    expect(
      new ComplexValueObject("test", 1).equals(
        new ComplexValueObject("test", 1),
      ),
    ).toBe(true);
  });

  test("diferentes quando o conteúdo difere", () => {
    const valueObject1 = new StringValueObject("test");

    expect(valueObject1.equals(new StringValueObject("test2"))).toBe(false);
    expect(valueObject1.equals(null as never)).toBe(false);
    expect(valueObject1.equals(undefined as never)).toBe(false);

    const complexValueObject1 = new ComplexValueObject("test", 1);
    expect(complexValueObject1.equals(new ComplexValueObject("test", 2))).toBe(
      false,
    );
    expect(complexValueObject1.equals(null as never)).toBe(false);
  });

  test("compara Date, Map, Set e grafos de valores estruturados", () => {
    const left = new StructuredValueObject({
      date: new Date("2026-12-24T00:00:00.000Z"),
      map: new Map([["key", { amount: 4 }]]),
      set: new Set(["a", "b"]),
    });
    const same = new StructuredValueObject({
      date: new Date("2026-12-24T00:00:00.000Z"),
      map: new Map([["key", { amount: 4 }]]),
      set: new Set(["b", "a"]),
    });
    const different = new StructuredValueObject({
      date: new Date("2026-12-25T00:00:00.000Z"),
      map: new Map([["key", { amount: 4 }]]),
      set: new Set(["a", "b"]),
    });

    expect(left.equals(same)).toBe(true);
    expect(left.equals(different)).toBe(false);
  });

  test("mesmo conteúdo em classes diferentes não são iguais", () => {
    const string = new StringValueObject("test");
    const other = new OtherStringValueObject("test");

    expect(string.equals(other as never)).toBe(false);
  });
});
