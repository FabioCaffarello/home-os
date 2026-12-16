import { ClerkProvider } from "@clerk/react";
import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App } from "./shell";
import "./style.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");

const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

function Bootstrap() {
  if (!publishableKey) {
    return (
      <main className="setup-page">
        <p className="eyebrow">HOME OS</p>
        <h1>Configuração necessária</h1>
        <p>
          O provedor de identidade ainda não foi configurado para este ambiente.
        </p>
      </main>
    );
  }

  return (
    <ClerkProvider publishableKey={publishableKey} afterSignOutUrl="/sign-in">
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ClerkProvider>
  );
}

createRoot(root).render(
  <React.StrictMode>
    <Bootstrap />
  </React.StrictMode>,
);
