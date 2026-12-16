import { describe, expect, it } from "vitest";

import {
  daysBetweenUtc,
  startOfUtcDay,
} from "../../../../src/shared/domain/calendar-day";

describe("startOfUtcDay", () => {
  it("descarta a hora, e o dia é o UTC", () => {
    expect(startOfUtcDay(new Date("2026-11-30T23:59:59.999Z"))).toBe(
      Date.UTC(2026, 10, 30),
    );
    expect(startOfUtcDay(new Date("2026-11-30T00:00:00.000Z"))).toBe(
      Date.UTC(2026, 10, 30),
    );
  });
});

describe("daysBetweenUtc", () => {
  it("é zero no mesmo dia, qualquer que seja a hora dos dois", () => {
    // A razão de a função existir: um prazo que vence hoje não está vencido às
    // 00h01 de hoje.
    expect(
      daysBetweenUtc(
        new Date("2026-11-30T00:01:00.000Z"),
        new Date("2026-11-30T23:00:00.000Z"),
      ),
    ).toBe(0);
  });

  it("conta dias de calendário, e não blocos de 24 horas", () => {
    // 23h59 → 00h01 do dia seguinte são dois minutos, e um dia de calendário.
    expect(
      daysBetweenUtc(
        new Date("2026-11-29T23:59:00.000Z"),
        new Date("2026-11-30T00:01:00.000Z"),
      ),
    ).toBe(1);
  });

  it("é negativo quando o destino é anterior", () => {
    expect(
      daysBetweenUtc(
        new Date("2026-12-10T12:00:00.000Z"),
        new Date("2026-11-30T12:00:00.000Z"),
      ),
    ).toBe(-10);
  });

  it("atravessa a virada de ano", () => {
    expect(
      daysBetweenUtc(
        new Date("2025-12-31T00:00:00.000Z"),
        new Date("2026-01-01T00:00:00.000Z"),
      ),
    ).toBe(1);
  });
});
