"use client";

import { useEffect, useState, type FormEvent } from "react";

type Invitation = { userId: string; email: string; displayName: string; joinedAt: string | null; revokedAt: string | null; canRevoke: boolean };

async function fetchInvitations(signal?: AbortSignal) {
  const response = await fetch("/api/users/invitations", { cache: "no-store", signal });
  if (!response.ok) throw new Error("Could not load invitations. Check the Hub email configuration.");
  return response.json() as Promise<{ invitations: Invitation[]; preview: boolean }>;
}

export default function TeamInvitations({ departments, onChanged }: { departments: string[]; onChanged: () => void }) {
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [preview, setPreview] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [department, setDepartment] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetchInvitations(controller.signal).then((payload) => {
      setInvitations(payload.invitations);
      setPreview(payload.preview);
    }).catch((caught: Error) => {
      if (!controller.signal.aborted) setError(caught.message);
    });
    return () => controller.abort();
  }, []);

  async function act(payload: Record<string, string>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/users/invitations", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
      });
      const result = await response.json() as { message?: string; error?: string };
      if (!response.ok) throw new Error(result.error || "The invitation could not be updated.");
      setMessage(result.message || "Invitation updated.");
      if (payload.action === "invite") { setName(""); setEmail(""); setDepartment(""); }
      setConfirm(null);
      onChanged();
      const current = await fetchInvitations();
      setInvitations(current.invitations);
      setPreview(current.preview);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The invitation could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void act({ action: "invite", name, email, department });
  }

  return <section className="team-directory team-invitations">
    <header><div><small>INVITE-ONLY ACCESS</small><h2>Invite a student</h2>
      <p>Invite the email they already use. New members start with access to their assigned department. Manage leadership roles below.</p>
    </div></header>
    <form className="invite-form" onSubmit={invite}>
      <label>Name<input name="name" value={name} onChange={(event) => setName(event.target.value)} maxLength={100} required /></label>
      <label>Email<input name="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder={preview ? "student@example.test" : ""} maxLength={254} required /></label>
      <label>Department<select name="department" value={department} onChange={(event) => setDepartment(event.target.value)} required>
        <option value="">Choose a department</option>{departments.map((item) => <option key={item}>{item}</option>)}
      </select></label>
      <button className="primary small-primary" disabled={busy || !department}>Send invitation</button>
    </form>
    {preview && <p className="invite-note">Local demo: use addresses ending in .test. Mock invitations and codes appear in your terminal.</p>}
    {message && <p className="invite-note" role="status">{message}</p>}
    {error && <p className="invite-note auth-error" role="alert">{error}</p>}
    {invitations.length > 0 && <ul className="invite-list" aria-label="Invitations">{invitations.map((item) => <li key={item.userId}>
      <div><strong>{item.displayName}</strong><small>{item.email}</small></div>
      <span>{item.revokedAt ? "Revoked" : item.joinedAt ? "Joined" : "Pending"}</span>
      {!item.revokedAt && item.canRevoke && <div className="invite-actions">
        {!item.joinedAt && <button className="secondary" disabled={busy} onClick={() => void act({ action: "resend", userId: item.userId })}>Resend</button>}
        {confirm === item.userId ? <>
          <button className="secondary" disabled={busy} onClick={() => void act({ action: "revoke", userId: item.userId })}>Confirm revoke</button>
          <button className="secondary" disabled={busy} onClick={() => setConfirm(null)}>Cancel</button>
        </> : <button className="secondary" disabled={busy} onClick={() => setConfirm(item.userId)}>Revoke access</button>}
      </div>}
    </li>)}</ul>}
  </section>;
}
