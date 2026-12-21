/** @vitest-environment jsdom */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HouseholdFormState } from "../contracts";
import { CreateHouseholdForm } from "./create-household-form";

afterEach(cleanup);

describe("Household onboarding form", () => {
  it("associates server validation errors with the field and focuses it", async () => {
    const action = vi.fn(
      async (_state: HouseholdFormState, formData: FormData) => ({
        nameError: "Use até 80 caracteres para o nome.",
        nameValue: String(formData.get("name")).slice(0, 80),
      }),
    );
    render(<CreateHouseholdForm action={action} requestKey="synthetic-key" />);
    const input = screen.getByRole("textbox", {
      name: "Nome da casa",
    }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Casa teste" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar casa" }));

    const error = await screen.findByText("Use até 80 caracteres para o nome.");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(error.id);
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(input.value).toBe("Casa teste");
  });

  it("shows pending feedback and disables duplicate interaction while an action is pending", async () => {
    let finishAction: ((state: HouseholdFormState) => void) | undefined;
    const action = vi.fn(
      () =>
        new Promise<HouseholdFormState>((resolve) => {
          finishAction = resolve;
        }),
    );
    render(<CreateHouseholdForm action={action} requestKey="synthetic-key" />);
    fireEvent.change(screen.getByRole("textbox", { name: "Nome da casa" }), {
      target: { value: "Casa teste" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Criar casa" }));

    const pending = await screen.findByRole("button", { name: "Criando…" });
    expect((pending as HTMLButtonElement).disabled).toBe(true);
    finishAction?.({ nameValue: "" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Criar casa" })).toBeTruthy(),
    );
  });
});
