import { describe, expect, test } from "vitest";

import { ValueObject } from "../../../../src/shared/domain/value-object";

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

  test("mesmo conteúdo em classes diferentes não são iguais", () => {
    const string = new StringValueObject("test");
    const other = new OtherStringValueObject("test");

    expect(string.equals(other as never)).toBe(false);
  });

  test("compara valores aninhados, NaN e ciclos sem depender de APIs do Node", () => {
    class NestedValueObject extends ValueObject {
      constructor(readonly value: unknown) {
        super();
      }
    }

    const left: { value?: unknown } = {};
    left.value = left;
    const right: { value?: unknown } = {};
    right.value = right;

    expect(
      new NestedValueObject({ values: [Number.NaN, new Date(0)] }).equals(
        new NestedValueObject({ values: [Number.NaN, new Date(0)] }),
      ),
    ).toBe(true);
    expect(
      new NestedValueObject(left).equals(new NestedValueObject(right)),
    ).toBe(true);
    expect(
      new NestedValueObject(new Map([["key", 1]])).equals(
        new NestedValueObject(new Map([["key", 2]])),
      ),
    ).toBe(false);
  });
});
