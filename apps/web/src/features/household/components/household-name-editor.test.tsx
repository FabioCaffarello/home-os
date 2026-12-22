/** @vitest-environment jsdom */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HouseholdRenameFormState } from "../contracts";
import { HouseholdNameEditor } from "./household-name-editor";

afterEach(cleanup);

describe("Household profile name editor", () => {
  it("submits the explicit target and expected value and focuses field errors", async () => {
    const action = vi.fn(
      async (
        _state: HouseholdRenameFormState,
        formData: FormData,
      ): Promise<HouseholdRenameFormState> => ({
        status: "error",
        nameError: "Use até 80 caracteres para o nome.",
        nameValue: String(formData.get("name")),
      }),
    );
    render(
      <HouseholdNameEditor
        action={action}
        currentName="Casa Azul"
        householdId="123e4567-e89b-42d3-a456-426614174000"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Editar nome" }));
    const input = screen.getByRole("textbox", {
      name: "Novo nome da casa",
    }) as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(input));
    fireEvent.change(input, { target: { value: "Casa 🙂".repeat(15) } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar nome" }));

    const error = await screen.findByText("Use até 80 caracteres para o nome.");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(error.id);
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(input.value).toBe("Casa 🙂".repeat(15));
    expect(action).toHaveBeenCalledWith(
      expect.objectContaining({ nameValue: "Casa Azul" }),
      expect.any(FormData),
    );
    const submitted = action.mock.calls[0]?.[1];
    expect(submitted?.get("householdId")).toBe(
      "123e4567-e89b-42d3-a456-426614174000",
    );
    expect(submitted?.get("expectedName")).toBe("Casa Azul");
  });

  it("disables save and cancellation while a mutation is pending", async () => {
    let finishAction: ((state: HouseholdRenameFormState) => void) | undefined;
    const action = vi.fn(
      (_state: HouseholdRenameFormState, _formData: FormData) =>
        new Promise<HouseholdRenameFormState>((resolve) => {
          finishAction = resolve;
        }),
    );
    render(
      <HouseholdNameEditor
        action={action}
        currentName="Casa Azul"
        householdId="123e4567-e89b-42d3-a456-426614174000"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Editar nome" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar nome" }));

    const save = await screen.findByRole("button", { name: "Salvando…" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Cancelar" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    finishAction?.({
      status: "success",
      nameValue: "Casa Azul",
      message: "Este nome já está atualizado.",
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Editar nome" })).toBeTruthy(),
    );
  });

  it("cancels without invoking the mutation and returns focus to edit", async () => {
    const action = vi.fn(
      async (
        _state: HouseholdRenameFormState,
      ): Promise<HouseholdRenameFormState> => ({ nameValue: "Casa Azul" }),
    );
    render(
      <HouseholdNameEditor
        action={action}
        currentName="Casa Azul"
        householdId="123e4567-e89b-42d3-a456-426614174000"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Editar nome" }));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Novo nome da casa" }),
      {
        target: { value: "Nome não salvo" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(action).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("textbox", { name: "Novo nome da casa" }),
    ).toBeNull();
    const edit = screen.getByRole("button", { name: "Editar nome" });
    await waitFor(() => expect(document.activeElement).toBe(edit));
  });

  it("announces a recoverable conflict and displays the latest name", async () => {
    const action = vi.fn(
      async (): Promise<HouseholdRenameFormState> => ({
        status: "conflict",
        message:
          "O nome foi alterado por outra pessoa. Confira o nome atual e tente novamente.",
        nameValue: "Casa tentada",
      }),
    );
    const { rerender } = render(
      <HouseholdNameEditor
        action={action}
        currentName="Casa Azul"
        householdId="123e4567-e89b-42d3-a456-426614174000"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Editar nome" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar nome" }));
    await screen.findByText(
      "O nome foi alterado por outra pessoa. Confira o nome atual e tente novamente.",
    );
    rerender(
      <HouseholdNameEditor
        action={action}
        currentName="Casa Verde"
        householdId="123e4567-e89b-42d3-a456-426614174000"
      />,
    );
    expect(screen.getByText("Nome atual: Casa Verde")).toBeTruthy();
  });
});
