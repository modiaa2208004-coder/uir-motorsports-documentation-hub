export const BOOTSTRAP_USER_ID = "email-bootstrap-admin";
export const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
export const EMAIL_CODE_COOLDOWN_MS = 60 * 1000;
export const EMAIL_CODE_MAX_ATTEMPTS = 5;

export function normalizeEmail(value: unknown) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(email)
    ? email : null;
}

export function emailAuthConfig() {
  const origin = exactOrigin(process.env.HUB_PUBLIC_URL);
  const secret = process.env.AUTH_SECRET;
  if (!origin || !secret || secret.length < 32) return null;
  const bootstrapEmail = normalizeEmail(process.env.EMAIL_BOOTSTRAP_ADMIN_EMAIL);
  const bootstrapName = process.env.EMAIL_BOOTSTRAP_ADMIN_NAME?.trim().slice(0, 100) || "Team administrator";
  if (process.env.EMAIL_AUTH_DELIVERY === "preview") {
    if (process.env.NODE_ENV !== "development" || !/^http:\/\/127\.0\.0\.1(?::\d+)?$/.test(origin)) return null;
    return { delivery: "preview", origin, secret, bootstrapEmail, bootstrapName, audience: `preview:${origin}` } as const;
  }
  if (process.env.EMAIL_AUTH_DELIVERY !== "supabase" || !origin.startsWith("https://")) return null;
  const projectUrl = exactOrigin(process.env.SUPABASE_URL);
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
  const adminKey = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!projectUrl?.startsWith("https://") || !publicKey || !adminKey || publicKey === adminKey) return null;
  return { delivery: "supabase", origin, secret, bootstrapEmail, bootstrapName, audience: `supabase:${projectUrl}:${origin}`, projectUrl, publicKey, adminKey } as const;
}

export type EmailAuthConfig = NonNullable<ReturnType<typeof emailAuthConfig>>;

export function allowedEmail(value: unknown, config: EmailAuthConfig) {
  const email = normalizeEmail(value);
  return email && (config.delivery !== "preview" || email.endsWith(".test")) ? email : null;
}

export function validJsonOrigin(request: Request, config: EmailAuthConfig) {
  return request.headers.get("origin") === config.origin
    && request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json";
}

export async function readAuthJson(request: Request): Promise<Record<string, unknown> | null> {
  // These endpoints accept small forms only. The deployed ingress should also cap body size.
  try {
    const body = await request.text();
    if (body.length > 4096) return null;
    const parsed: unknown = JSON.parse(body);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function exactOrigin(raw: string | undefined) {
  try {
    if (!raw) return null;
    const parsed = new URL(raw);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && !parsed.username && !parsed.password
      && parsed.pathname === "/" && !parsed.search && !parsed.hash ? parsed.origin : null;
  } catch {
    return null;
  }
}
