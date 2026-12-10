"use client";

import { useState, type FormEvent } from "react";

export default function EmailLoginForm({ configured, preview }: { configured: boolean; preview: boolean }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(action: "request" | "verify") {
    if (busy) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch(`/api/auth/email/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(action === "request" ? { email } : { email, code }),
      });
      const result = await response.json() as { error?: string; message?: string };
      if (!response.ok) throw new Error(result.error || "Could not sign in.");
      if (action === "verify") window.location.assign("/");
      else setMessage(result.message || "Check your inbox.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit("verify");
  }

  return <main className="auth-shell">
    <section className="auth-card">
      <span className="auth-mark">UIR</span>
      <small className="auth-kicker">UIR MOTORSPORTS · DOCUMENTATION HUB</small>
      <h1>Sign in with email.</h1>
      <p>Use the address the team invited. Enter the six-digit code from your invitation, or request a new one.</p>
      {preview && <p className="auth-preview-note">Local demo only. Use a .test address. Mock emails appear in the terminal running the Hub.</p>}
      {!configured ? <p className="auth-error" role="alert">Email sign-in is not configured. Contact the Hub administrator.</p> :
        <form onSubmit={signIn}>
          <label className="auth-label" htmlFor="signin-email">Invited email address</label>
          <input id="signin-email" name="email" type="email" maxLength={254} autoComplete="email" value={email} onChange={(event) => {
            setEmail(event.target.value); setCode(""); setMessage(""); setError("");
          }} required />
          <button type="button" className="secondary auth-submit" disabled={busy || !email.trim()} onClick={() => void submit("request")}>Send me a code</button>
          <label className="auth-label" htmlFor="signin-code">Six-digit code</label>
          <input id="signin-code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} required />
          {message && <p role="status">{message}</p>}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="primary auth-submit" disabled={busy || !email.trim() || code.length !== 6}>{busy ? "Please wait…" : "Sign in →"}</button>
        </form>
      }
    </section>
  </main>;
}
