import { after } from "next/server";
import { authMode } from "../../../../auth";
import { allowedEmail, emailAuthConfig, readAuthJson, validJsonOrigin } from "../../../../email-auth/config";
import { sendEmailCode } from "../../../../email-auth/delivery";
import { accessForCodeRequest } from "../../../../email-auth/store";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (authMode() !== "email") return Response.json({ error: "Email sign-in is disabled." }, { status: 404 });
  const config = emailAuthConfig();
  if (!config) return Response.json({ error: "Email sign-in is not configured." }, { status: 503 });
  if (!validJsonOrigin(request, config)) return Response.json({ error: "Open the Hub directly to sign in." }, { status: 403 });
  const body = await readAuthJson(request);
  const email = allowedEmail(body?.email, config);
  if (!email) return Response.json({ error: config.delivery === "preview" ? "Use a demo address ending in .test." : "Enter a valid email address." }, { status: 400 });

  // Always return the same response for valid addresses. Mail delivery time
  // must not disclose whether an address is on the invitation list.
  after(async () => {
    try {
      const access = accessForCodeRequest(email, config);
      if (access && await sendEmailCode(access, config) === "failed") console.warn("Hub email code delivery failed.");
    } catch {
      console.warn("Hub email code request could not be processed.");
    }
  });
  return Response.json({ message: "If this address has access, a code will arrive shortly. Wait a minute before requesting another." }, { status: 202 });
}
