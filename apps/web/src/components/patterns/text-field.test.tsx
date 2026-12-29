/** @vitest-environment jsdom */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TextField } from "./text-field";

afterEach(cleanup);

describe("TextField", () => {
  it("associates a label and description with its input", () => {
    render(
      <TextField
        description="Até 80 caracteres."
        id="household-name"
        label="Nome da casa"
        name="name"
      />,
    );

    const input = screen.getByRole("textbox", { name: "Nome da casa" });
    expect(input.getAttribute("aria-describedby")).toBe("household-name-help");
    expect(input.getAttribute("aria-invalid")).toBe("false");
    expect(screen.getByText("Até 80 caracteres.").id).toBe(
      "household-name-help",
    );
  });

  it("announces the field error association and preserves the supplied value", () => {
    render(
      <TextField
        defaultValue="Casa"
        error="Use até 80 caracteres."
        id="household-name"
        label="Nome da casa"
        name="name"
      />,
    );

    const input = screen.getByRole("textbox", { name: "Nome da casa" });
    expect((input as HTMLInputElement).value).toBe("Casa");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("household-name-error");
    expect(screen.getByText("Use até 80 caracteres.").id).toBe(
      "household-name-error",
    );
  });
});
