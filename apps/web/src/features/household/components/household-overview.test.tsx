/** @vitest-environment jsdom */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { HouseholdOverview } from "./household-overview";

afterEach(cleanup);

describe("Household overview", () => {
  it("shows the selected household name and membership role", () => {
    const name = "家".repeat(80);
    render(<HouseholdOverview household={{ name, role: "administrator" }} />);

    expect(screen.getByRole("heading", { name })).toBeTruthy();
    expect(screen.getByText("Seu acesso")).toBeTruthy();
    expect(screen.getByText("Administrador")).toBeTruthy();
  });
});
