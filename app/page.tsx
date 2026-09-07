"use client";

import { Component, lazy, Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import LoginScreen from "./components/login-screen";
import { ApiError, apiRequest, tokenStorage, type AppUser } from "./lib/api";

// Charts, drawers and order forms load only after authentication.
const Workspace = lazy(() => import("./workspace"));

class WorkspaceBoundary extends Component<{ children: ReactNode; onLogout: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <main className="login-shell"><div className="login-card"><h1>工作区加载失败</h1><p>请检查网络后重新加载。</p><button className="button primary" onClick={() => location.reload()}>重新加载</button><button className="button secondary" onClick={this.props.onLogout}>返回登录</button></div></main>;
    return this.props.children;
  }
}

export default function Home() {
  const [session, setSession] = useState<{ token: string; user: AppUser } | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestRef = useRef<AbortController | null>(null);
  const submitting = useRef(false);

  useEffect(() => {
    const token = tokenStorage.read();
    if (!token) return;
    const controller = new AbortController();
    requestRef.current = controller;
    // Leave the same login card mounted while only the session is checked.
    void (async () => {
      setRestoring(true);
      try {
        const user = await apiRequest<AppUser>("/auth/me", token, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) });
        if (!controller.signal.aborted) setSession({ token, user });
      } catch (failure) {
        if (controller.signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401) tokenStorage.write("");
        setError(failure instanceof ApiError ? failure.message : "恢复登录暂时失败，请检查网络或重新登录");
      } finally {
        if (!controller.signal.aborted) setRestoring(false);
      }
    })();
    return () => controller.abort();
  }, []);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || restoring) return;
    const form = new FormData(event.currentTarget);
    const username = String(form.get("username") || "").trim();
    const password = String(form.get("password") || "");
    if (!username || !password) { setError("请输入用户名和密码"); return; }
    submitting.current = true; setBusy(true); setError("");
    try {
      const result = await apiRequest<{ access_token: string; user: AppUser }>("/auth/login", "", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }),
      });
      tokenStorage.write(result.access_token);
      setSession({ token: result.access_token, user: result.user });
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : "暂时无法登录，请检查网络后重试");
    } finally { submitting.current = false; setBusy(false); }
  }

  function logout() { tokenStorage.write(""); setSession(null); setRestoring(false); setError(""); }

  if (!session) return <LoginScreen error={error} busy={busy} restoring={restoring} onSubmit={handleLogin} onCancelRestore={() => {
    requestRef.current?.abort(); tokenStorage.write(""); setRestoring(false); setError("");
  }} />;

  return <WorkspaceBoundary onLogout={logout}><Suspense fallback={<main className="login-shell"><div className="login-card loading-card" role="status"><h1>登录成功</h1><p>正在打开工作区…</p></div></main>}><Workspace initialToken={session.token} initialUser={session.user} onLogout={logout} /></Suspense></WorkspaceBoundary>;
}
