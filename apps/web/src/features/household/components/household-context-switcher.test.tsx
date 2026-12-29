/** @vitest-environment jsdom */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
}));

import { HouseholdContextSwitcher } from "./household-context-switcher";

afterEach(() => {
  cleanup();
  router.refresh.mockClear();
});

const selectedHome = {
  id: "house-a",
  name: "Casa da Rua das Flores, 123 — bloco dos fundos",
  role: "administrator" as const,
  selected: true,
};

describe("household context presentation", () => {
  it("shows the full selected name and omits switching for one available house", () => {
    render(
      <HouseholdContextSwitcher
        action={async () => ({
          status: "success",
          message: "Casa selecionada.",
        })}
        households={[selectedHome]}
      />,
    );

    expect(screen.getByText(selectedHome.name)).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(
      screen.getByRole("region", { name: "Contexto da casa" }),
    ).toBeTruthy();
  });

  it("offers the available membership when no household context is selected", () => {
    render(
      <HouseholdContextSwitcher
        action={async () => ({
          status: "success",
          message: "Casa selecionada.",
        })}
        households={[{ ...selectedHome, selected: false }]}
      />,
    );

    expect(screen.getByRole("status").textContent).toBe(
      "Nenhuma casa selecionada.",
    );
    expect(
      screen.getByRole("combobox", { name: "Casa para usar" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Usar casa" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("previews the full target name while leaving the selected context unchanged", () => {
    const nextHouse = {
      id: "house-b",
      name: "Casa comprida para validar seleção sem corte em telas estreitas",
      role: "member" as const,
      selected: false,
    };
    render(
      <HouseholdContextSwitcher
        action={async () => ({
          status: "success",
          message: "Casa selecionada.",
        })}
        households={[selectedHome, nextHouse]}
      />,
    );

    const selector = screen.getByRole("combobox", { name: "Casa para usar" });
    expect(screen.getByText(selectedHome.name)).toBeTruthy();
    fireEvent.change(selector, { target: { value: nextHouse.id } });

    expect(screen.getByText(`Casa para usar: ${nextHouse.name}`)).toBeTruthy();
    expect(selector.getAttribute("aria-describedby")).toBe(
      "household-context-current-name household-context-target-name",
    );
    expect(screen.getByText(selectedHome.name)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Usar casa" })).toBeTruthy();
  });

  it("keeps the action result visible and refreshes the authorized server context", async () => {
    const action = vi.fn(async () => ({
      status: "success" as const,
      message: "Casa selecionada.",
    }));
    render(
      <HouseholdContextSwitcher
        action={action}
        households={[
          selectedHome,
          {
            ...selectedHome,
            id: "house-b",
            name: "Outra casa",
            selected: false,
          },
        ]}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Usar casa" }));
    });

    expect(action).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toBe("Casa selecionada.");
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });
});
