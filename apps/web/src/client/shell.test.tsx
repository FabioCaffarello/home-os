// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "./shell";

const harness = vi.hoisted(() => ({
  isLoaded: true,
  isSignedIn: false,
  getToken: vi.fn(async () => "clerk-test-token"),
  userLoaded: true,
  user: {
    firstName: "Ana",
    fullName: "Ana Silva",
    username: "ana",
    imageUrl: "https://images.example.test/avatar.png",
  },
}));

vi.mock("@clerk/react", () => ({
  SignIn: () => <div data-testid="clerk-sign-in">Clerk sign-in</div>,
  UserButton: () => <button type="button" aria-label="Conta" />,
  useAuth: () => harness,
  useUser: () => ({ isLoaded: harness.userLoaded, user: harness.user }),
}));

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  harness.isLoaded = true;
  harness.isSignedIn = false;
  harness.userLoaded = true;
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("routes signed-out visitors to operator-provisioned sign-in", () => {
  renderAt("/");
  expect(
    screen.getByText("O acesso é disponibilizado por convite."),
  ).toBeTruthy();
  expect(screen.getByTestId("clerk-sign-in")).toBeTruthy();
});

it("requires local account authorization before showing the product shell", async () => {
  harness.isSignedIn = true;
  vi.mocked(fetch).mockResolvedValue(Response.json({ authenticated: true }));

  renderAt("/");

  expect(
    await screen.findByRole("heading", { name: "Seu espaço começa aqui" }),
  ).toBeTruthy();
  expect(fetch).toHaveBeenCalledWith(
    "/api/app/session",
    expect.objectContaining({
      headers: { Authorization: "Bearer clerk-test-token" },
    }),
  );
});

it("keeps a valid Clerk session outside the product when the local account is denied", async () => {
  harness.isSignedIn = true;
  vi.mocked(fetch).mockResolvedValue(
    Response.json({ status: "forbidden" }, { status: 403 }),
  );

  renderAt("/");

  expect(
    await screen.findByRole("heading", {
      name: "Esta conta ainda não tem acesso.",
    }),
  ).toBeTruthy();
  expect(screen.queryByText("Seu espaço começa aqui")).toBeNull();
});

it("shows a generic unavailable state when authorization cannot be verified", async () => {
  harness.isSignedIn = true;
  vi.mocked(fetch).mockRejectedValue(
    new Error("private infrastructure detail"),
  );

  renderAt("/");

  expect(
    await screen.findByRole("heading", {
      name: "Não foi possível verificar sua conta.",
    }),
  ).toBeTruthy();
  await waitFor(() =>
    expect(screen.queryByText("private infrastructure detail")).toBeNull(),
  );
});

it("shows provider-owned name and avatar on the local profile route", async () => {
  harness.isSignedIn = true;
  vi.mocked(fetch).mockResolvedValue(Response.json({ authenticated: true }));

  renderAt("/profile");

  expect(
    await screen.findByRole("heading", { name: "Seu perfil" }),
  ).toBeTruthy();
  expect(screen.getByText("Ana Silva")).toBeTruthy();
  expect(document.querySelector("img.avatar")?.getAttribute("src")).toBe(
    "https://images.example.test/avatar.png",
  );
});
