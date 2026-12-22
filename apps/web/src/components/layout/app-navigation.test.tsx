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
    ["/app", "Visão geral"],
    ["/app/household", "Casa"],
    ["/app/household/details", "Casa"],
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
      screen
        .getByRole("link", { name: "Visão geral" })
        .hasAttribute("aria-current"),
    ).toBe(false);
  });
});
