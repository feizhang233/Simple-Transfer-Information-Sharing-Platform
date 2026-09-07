"use client";

import { Eye, EyeOff, ShieldCheck, UserRound, WalletCards } from "lucide-react";
import { type FormEvent, useState } from "react";

export default function LoginScreen({ error, busy, restoring, onSubmit, onCancelRestore }: {
  error: string; busy: boolean; restoring: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancelRestore: () => void;
}) {
  const [showPassword, setShowPassword] = useState(false);
  return <main className="login-shell">
    <form className="login-card" noValidate onSubmit={onSubmit} aria-busy={busy || restoring}>
      <div className="login-brand"><span className="brand-mark"><WalletCards size={22} /></span><span><b>款序</b><em>共享付款台</em></span></div>
      <span className="eyebrow">SECURE SIGN IN</span><h1>登录工作区</h1>
      <p>使用你的账号登录。首次登录后需要立即更新密码。</p>
      <label><span>用户名</span><div className="input-wrap"><UserRound size={17} /><input required name="username" autoComplete="username" placeholder="例如：user1" disabled={busy || restoring} /></div></label>
      <label><span>密码</span><div className="input-wrap"><ShieldCheck size={17} /><input required name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" placeholder="请输入密码" disabled={busy || restoring} /><button type="button" className="icon-button" aria-label={showPassword ? "隐藏密码" : "显示密码"} aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label>
      <div className="login-feedback" aria-live="polite">{error && <div className="login-error" role="alert">{error}</div>}{restoring && <span>正在恢复登录… <button type="button" className="text-button" onClick={onCancelRestore}>使用其他账号</button></span>}</div>
      <button className="button primary login-submit" type="submit" disabled={busy || restoring}>{busy ? "正在登录…" : "登录"}</button>
      <div className="login-note"><ShieldCheck size={16} /><span>初始账号为 user1、user2、user3。请向管理员获取初始密码。</span></div>
    </form>
  </main>;
}
