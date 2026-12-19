/** @vitest-environment jsdom */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AccountCard } from "./account-card";

afterEach(cleanup);

describe("identity account presentation", () => {
  it("renders the authorized profile in a named semantic region", () => {
    render(
      <AccountCard displayName="Ana Example" emailAddress="ana@example.test" />,
    );

    expect(screen.getByRole("region", { name: "Sua conta" })).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Sua conta", level: 2 }),
    ).toBeTruthy();
    expect(screen.getByText("Ana Example")).toBeTruthy();
    expect(screen.getByText("ana@example.test")).toBeTruthy();
  });

  it("omits email presentation when the provider has no primary address", () => {
    render(<AccountCard displayName="Sua conta" />);

    expect(screen.getByRole("region", { name: "Sua conta" })).toBeTruthy();
    expect(screen.queryByText("ana@example.test")).toBeNull();
  });
});
