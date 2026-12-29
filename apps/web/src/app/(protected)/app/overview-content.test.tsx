/** @vitest-environment jsdom */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { OverviewContent } from "./overview-content";

afterEach(cleanup);

describe("protected overview states", () => {
  it("shows the selected household and a route to its details", () => {
    render(
      <OverviewContent
        result={{
          status: "selected",
          household: { name: "Casa de teste", role: "administrator" },
        }}
      />,
    );

    expect(screen.getByRole("heading", { name: "Casa de teste" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ver casa" })).toBeTruthy();
    expect(screen.getByText("Administrador")).toBeTruthy();
  });

  it("offers creation and invitation entry only during household onboarding", () => {
    const { rerender } = render(
      <OverviewContent result={{ status: "onboarding" }} />,
    );
    expect(
      screen.getByRole("link", { name: "Criar casa" }).getAttribute("href"),
    ).toBe("/app/household#create-household");
    expect(
      screen
        .getByRole("link", { name: "Tenho um convite" })
        .getAttribute("href"),
    ).toBe("/app/household#join-with-invitation");

    rerender(<OverviewContent result={{ status: "selection-unavailable" }} />);
    expect(screen.getByRole("alert").textContent).toContain(
      "Não foi possível confirmar sua casa selecionada",
    );
    expect(screen.queryByRole("link", { name: "Criar casa" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Tenho um convite" })).toBeNull();
  });

  it("keeps denied and unavailable outcomes distinct", () => {
    const { rerender } = render(
      <OverviewContent result={{ status: "forbidden" }} />,
    );
    expect(
      screen.getByRole("heading", { name: "Acesso não autorizado" }),
    ).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();

    rerender(<OverviewContent result={{ status: "unavailable" }} />);
    expect(
      screen.getByRole("heading", {
        name: "Não foi possível carregar sua visão geral",
      }),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Tentar novamente" })).toBeTruthy();
  });
});
