import { version } from "../../../../package.json";
import React from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

function App() {
  return (
    <main>
      <div className="top">
        <span className="mark">⌂</span>
        <span>HOME OS</span>
        <span className="tag">ENGINEERING FOUNDATION</span>
      </div>
      <section>
        <p className="eyebrow">UM ESPAÇO PARA A VIDA COMPARTILHADA</p>
        <h1>
          Uma casa.
          <br />
          <em>Um lugar para tudo.</em>
        </h1>
        <p className="lead">
          Estamos preparando uma base simples, segura e duradoura para organizar
          a vida em casa.
        </p>
        <div className="line" />
        <div className="status">
          <span className="dot" /> FASE 0 <span>·</span> FUNDAÇÃO DE ENGENHARIA
        </div>
      </section>
      <footer>
        <span>HOME OS</span>
        <span>Feito para construir com cuidado.</span>
        <span>v{version} · 2027 →</span>
      </footer>
    </main>
  );
}
const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");
createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
