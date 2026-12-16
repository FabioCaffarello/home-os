import { SignIn, useAuth, UserButton, useUser } from "@clerk/react";
import { useEffect, useState } from "react";
import { Navigate, NavLink, Route, Routes } from "react-router";

function SignInPage() {
  return (
    <main className="auth-page">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          ⌂
        </span>
        <span>HOME OS</span>
      </div>
      <section className="auth-card">
        <p className="eyebrow">SEU ESPAÇO PRIVADO</p>
        <h1>Entre na sua casa.</h1>
        <p className="muted">O acesso é disponibilizado por convite.</p>
        <SignIn
          routing="path"
          path="/sign-in"
          forceRedirectUrl="/"
          signUpUrl="/sign-in"
          appearance={{ elements: { footerAction: "hidden" } }}
        />
      </section>
    </main>
  );
}

function HomePage() {
  const { isLoaded, user } = useUser();
  if (!isLoaded) return <p role="status">Carregando seu espaço…</p>;

  const name = user?.firstName ?? user?.fullName ?? "Bem-vinda(o)";

  return (
    <section className="welcome-card" aria-labelledby="welcome-title">
      <p className="eyebrow">SEU ESPAÇO PRIVADO</p>
      <h1 id="welcome-title">Olá, {name}.</h1>
      <p className="muted">
        Sua base para organizar a vida compartilhada está pronta para crescer.
      </p>
      <div className="empty-state">
        <span className="empty-icon" aria-hidden="true">
          ◌
        </span>
        <div>
          <h2>Seu espaço começa aqui</h2>
          <p>As áreas da casa aparecerão aqui quando forem configuradas.</p>
        </div>
      </div>
    </section>
  );
}

function ProfilePage() {
  const { isLoaded, user } = useUser();
  if (!isLoaded) return <p role="status">Carregando perfil…</p>;
  if (!user) return <Navigate to="/sign-in" replace />;

  return (
    <section className="welcome-card" aria-labelledby="profile-title">
      <p className="eyebrow">CONTA</p>
      <h1 id="profile-title">Seu perfil</h1>
      <div className="profile-card">
        <img className="avatar" src={user.imageUrl} alt="" />
        <div>
          <h2>{user.fullName ?? user.username ?? "Pessoa"}</h2>
        </div>
      </div>
      <p className="profile-note">
        Nome e imagem são fornecidos pelo provedor de identidade.
      </p>
    </section>
  );
}

function AuthenticatedShell() {
  return (
    <div className="app-shell">
      <header className="app-header">
        <NavLink className="brand" to="/" aria-label="Home OS, início">
          <span className="brand-mark" aria-hidden="true">
            ⌂
          </span>
          <span>HOME OS</span>
        </NavLink>
        <nav aria-label="Navegação principal">
          <NavLink end to="/">
            Início
          </NavLink>
          <NavLink to="/profile">Perfil</NavLink>
        </nav>
        <UserButton
          appearance={{ elements: { userButtonAvatarBox: "avatar-button" } }}
        />
      </header>
      <main className="app-main">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <footer className="app-footer">
        <span>HOME OS</span>
        <span>Um espaço privado para a vida compartilhada.</span>
      </footer>
    </div>
  );
}

function LocalAuthorizationGate() {
  const { getToken } = useAuth();
  const [state, setState] = useState<
    "loading" | "allowed" | "denied" | "unavailable"
  >("loading");

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await getToken();
        if (!token) {
          setState("denied");
          return;
        }
        const response = await fetch("/api/app/session", {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (response.ok) setState("allowed");
        else if (response.status === 401 || response.status === 403)
          setState("denied");
        else setState("unavailable");
      } catch {
        if (!controller.signal.aborted) setState("unavailable");
      }
    })();
    return () => controller.abort();
  }, [getToken]);

  if (state === "allowed") return <AuthenticatedShell />;
  if (state === "loading")
    return (
      <main className="setup-page" role="status">
        Verificando acesso…
      </main>
    );
  if (state === "denied")
    return (
      <main className="setup-page">
        <p className="eyebrow">ACESSO PRIVADO</p>
        <h1>Esta conta ainda não tem acesso.</h1>
        <p>Peça ao administrador do Home OS para habilitar sua conta.</p>
      </main>
    );
  return (
    <main className="setup-page" role="alert">
      <p className="eyebrow">ACESSO INDISPONÍVEL</p>
      <h1>Não foi possível verificar sua conta.</h1>
      <p>Tente novamente em instantes.</p>
    </main>
  );
}

export function App() {
  const { isLoaded, isSignedIn } = useAuth();
  if (!isLoaded) {
    return (
      <main className="setup-page" role="status">
        Carregando sessão…
      </main>
    );
  }

  if (isSignedIn) return <LocalAuthorizationGate />;

  return (
    <Routes>
      <Route path="/sign-in/*" element={<SignInPage />} />
      <Route path="*" element={<Navigate to="/sign-in" replace />} />
    </Routes>
  );
}
