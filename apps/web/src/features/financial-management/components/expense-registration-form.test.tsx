/** @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ExpenseRegistrationForm } from "./expense-registration-form";

afterEach(cleanup);

const context = {
  householdId: "00000000-0000-4000-8000-000000000010",
  members: [
    {
      membershipId: "00000000-0000-4000-8000-000000000011",
      label: "Você",
      currentUser: true,
    },
    {
      membershipId: "00000000-0000-4000-8000-000000000012",
      label: "Pessoa 2",
      currentUser: false,
    },
  ],
  agreementBlocked: false,
  versions: [
    {
      id: "00000000-0000-4000-8000-000000000013",
      sequence: 1,
      state: "active",
      effectiveFrom: "2026-12-01T00:00:00.000Z",
      effectiveUntil: null,
      participantMembershipIds: [
        "00000000-0000-4000-8000-000000000011",
        "00000000-0000-4000-8000-000000000012",
      ],
      participants: [
        {
          membershipId: "00000000-0000-4000-8000-000000000011",
          weightBasisPoints: 6000,
        },
        {
          membershipId: "00000000-0000-4000-8000-000000000012",
          weightBasisPoints: 4000,
        },
      ],
    },
  ],
};

describe("expense registration form", () => {
  it("exposes native required fields and an explicit review step", () => {
    render(
      <ExpenseRegistrationForm
        context={context}
        expenseId="expense"
        requestId="request"
        today="2026-12-29"
        previewExpense={async (state) => state}
        recordExpense={async (state) => state}
      />,
    );
    expect(screen.getByRole("heading", { name: "Nova despesa" })).toBeTruthy();
    expect(
      screen
        .getByRole("textbox", { name: "Valor em reais" })
        .getAttribute("required"),
    ).not.toBeNull();
    expect(
      screen
        .getByRole("textbox", { name: "O que foi pago?" })
        .getAttribute("required"),
    ).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Revisar divisão" }),
    ).toBeTruthy();
  });

  it("offers the real agreement version and only renders custom proportions when selected", () => {
    render(
      <ExpenseRegistrationForm
        context={context}
        expenseId="expense"
        requestId="request"
        today="2026-12-29"
        previewExpense={async (state) => state}
        recordExpense={async (state) => state}
      />,
    );
    fireEvent.click(
      screen.getByRole("radio", { name: "Proporção excepcional" }),
    );
    expect(screen.getAllByLabelText("Proporção (%)")).toHaveLength(2);
    fireEvent.click(screen.getByRole("radio", { name: "Acordo vigente" }));
    expect(
      screen.getByRole("combobox", { name: "Versão do acordo" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("option", { name: "Versão 1 · vigente" }),
    ).toBeTruthy();
  });
});
