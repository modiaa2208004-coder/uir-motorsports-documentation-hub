import { cookies } from "next/headers";
import { authMode, createSession, sessionCookieName, sessionTtlSeconds } from "../../../../auth";
import { allowedEmail, emailAuthConfig, readAuthJson, validJsonOrigin } from "../../../../email-auth/config";
import { verifyEmailCode } from "../../../../email-auth/delivery";
import { accessForEmail, beginAttempt, completeEmailSignIn, getEmailSessionUser, isAvailable } from "../../../../email-auth/store";

export const runtime = "nodejs";

function invalidCode() {
  return Response.json({ error: "This code couldn’t be used. Check the email and code, or request a new code." }, { status: 401 });
}

export async function POST(request: Request) {
  if (authMode() !== "email") return Response.json({ error: "Email sign-in is disabled." }, { status: 404 });
  const config = emailAuthConfig();
  if (!config) return Response.json({ error: "Email sign-in is not configured." }, { status: 503 });
  if (!validJsonOrigin(request, config)) return Response.json({ error: "Open the Hub directly to sign in." }, { status: 403 });
  const body = await readAuthJson(request);
  const email = allowedEmail(body?.email, config);
  const code = typeof body?.code === "string" ? body.code.trim() : "";
  if (!email || !/^\d{6}$/.test(code)) return invalidCode();

  try {
    const access = accessForEmail(email);
    if (!access?.providerUserId || !isAvailable(access, config)) return invalidCode();
    const challenge = beginAttempt(email);
    if (!challenge || !await verifyEmailCode(access, challenge, code, config)) return invalidCode();
    const id = completeEmailSignIn(challenge, access.providerUserId, config);
    const user = id ? getEmailSessionUser(id, email) : null;
    if (!user) return invalidCode();

    (await cookies()).set(sessionCookieName(), createSession(user), {
      httpOnly: true, secure: config.delivery === "supabase", sameSite: "lax", path: "/", maxAge: sessionTtlSeconds(),
    });
    return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  } catch {
    console.warn("Hub email sign-in could not be completed.");
    return Response.json({ error: "Sign-in is temporarily unavailable." }, { status: 503 });
  }
}
