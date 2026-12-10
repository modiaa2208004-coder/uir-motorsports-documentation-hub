import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { emailAccess, emailChallenges } from "../../db/schema";
import { normalizeEmail, type EmailAuthConfig } from "./config";
import { accessForEmail, bindProviderUser, checkPreviewCode, isAvailable, issueChallenge } from "./store";

type Access = typeof emailAccess.$inferSelect;
type Challenge = typeof emailChallenges.$inferSelect;
type LiveConfig = Extract<EmailAuthConfig, { delivery: "supabase" }>;

function provider(config: LiveConfig, admin = false) {
  return createClient(config.projectUrl, admin ? config.adminKey : config.publicKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: {
      fetch: (input, init) => fetch(input, { ...init, cache: "no-store", signal: AbortSignal.timeout(8_000) }),
    },
  }).auth;
}

async function provision(access: Access, config: EmailAuthConfig) {
  if (access.providerUserId) return true;
  if (config.delivery === "preview") return bindProviderUser(access, `preview:${access.userId}`);
  // Supabase's existing-user OTP flow can now run with public signup disabled.
  // This random password is discarded. The Hub grants no session until email OTP succeeds.
  const { data, error } = await provider(config, true).admin.createUser({
    email: access.email,
    password: randomBytes(32).toString("base64url"),
    email_confirm: true,
  });
  if (error || !data.user?.id || normalizeEmail(data.user.email) !== access.email) return false;
  return bindProviderUser(access, data.user.id);
}

export async function sendEmailCode(access: Access, config: EmailAuthConfig): Promise<"sent" | "cooldown" | "failed"> {
  if (!isAvailable(access, config)) return "failed";
  const challenge = issueChallenge(access.email, config);
  if (!challenge) return "cooldown";
  try {
    if (!await provision(access, config)) return "failed";
    const current = accessForEmail(access.email);
    if (!current || !isAvailable(current, config)) return "failed";
    if (config.delivery === "preview") {
      console.info(`[Hub demo inbox] ${access.email} | ${access.joinedAt ? "Your sign-in code" : "You're invited to the UIR Motorsports Hub"} | ${config.origin}/login | Code: ${challenge.code} (expires in 10 minutes)`);
      return "sent";
    }
    const { error } = await provider(config).signInWithOtp({
      email: access.email,
      options: { shouldCreateUser: false },
    });
    return error ? "failed" : "sent";
  } catch {
    return "failed";
  }
}

export async function verifyEmailCode(access: Access, challenge: Challenge, code: string, config: EmailAuthConfig) {
  if (!access.providerUserId) return false;
  if (config.delivery === "preview") return checkPreviewCode(challenge, code, config);
  try {
    const { data, error } = await provider(config).verifyOtp({ email: access.email, token: code, type: "email" });
    return !error && Boolean(data.session) && data.user?.id === access.providerUserId
      && normalizeEmail(data.user.email) === access.email;
  } catch {
    return false;
  }
}
