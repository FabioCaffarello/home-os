/** @vitest-environment jsdom */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PageHeader } from "./page-header";

afterEach(cleanup);

describe("PageHeader", () => {
  it("provides a page heading with optional supporting context", () => {
    render(
      <PageHeader
        description="A casa vinculada à sua conta."
        eyebrow="Visão geral"
        title="Sua casa"
      />,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Sua casa" }),
    ).toBeTruthy();
    expect(screen.getByText("Visão geral")).toBeTruthy();
    expect(screen.getByText("A casa vinculada à sua conta.")).toBeTruthy();
  });
});
