/** @vitest-environment jsdom */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const route = vi.hoisted(() => ({ pathname: "/app" }));

vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
}));

import { AppNavigation } from "./app-navigation";

afterEach(cleanup);

describe("protected application navigation", () => {
  it.each([
    ["/app", "Início"],
    ["/app/finances", "Finanças"],
    ["/app/finances/new", "Finanças"],
    ["/app/finances/00000000-0000-4000-8000-000000000001", "Finanças"],
    ["/app/household", "Casa"],
    ["/app/household/details", "Casa"],
    ["/app/agreements", "Acordos"],
  ])("marks %s as %s", (pathname, activeLabel) => {
    route.pathname = pathname;
    render(<AppNavigation />);

    expect(
      screen
        .getByRole("link", { name: activeLabel })
        .getAttribute("aria-current"),
    ).toBe("page");
  });

  it("does not select an accidental prefix match", () => {
    route.pathname = "/app/householdish";
    render(<AppNavigation />);

    expect(
      screen.getByRole("link", { name: "Casa" }).hasAttribute("aria-current"),
    ).toBe(false);
    expect(
      screen.getByRole("link", { name: "Início" }).hasAttribute("aria-current"),
    ).toBe(false);
  });

  it("exposes only the implemented protected destinations", () => {
    route.pathname = "/app";
    render(<AppNavigation />);

    expect(
      screen.getAllByRole("link").map((link) => link.getAttribute("href")),
    ).toEqual(["/app", "/app/finances", "/app/household", "/app/agreements"]);
  });
});
