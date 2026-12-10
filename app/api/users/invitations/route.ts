import { authMode, canManageTeam, requireApiUser } from "../../../auth";
import { allowedEmail, BOOTSTRAP_USER_ID, emailAuthConfig, readAuthJson, validJsonOrigin } from "../../../email-auth/config";
import { sendEmailCode } from "../../../email-auth/delivery";
import { accessForUserId, createInvitation, listEmailAccess, revokeEmailAccess } from "../../../email-auth/store";
import { ORGANIZATION_DEPARTMENTS } from "../../_lib/hierarchy";

export const runtime = "nodejs";

async function authorize() {
  if (authMode() !== "email") return Response.json({ error: "Email invitations are disabled." }, { status: 404 });
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (!canManageTeam(user)) return Response.json({ error: "Only a team administrator can manage invitations." }, { status: 403 });
  const config = emailAuthConfig();
  if (!config) return Response.json({ error: "Email delivery is not configured." }, { status: 503 });
  return { user, config };
}

export async function GET() {
  const auth = await authorize();
  if (auth instanceof Response) return auth;
  const invitations = listEmailAccess().sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((item) => ({ ...item, canRevoke: item.userId !== BOOTSTRAP_USER_ID && item.userId !== auth.user.id }));
  return Response.json({ invitations, preview: auth.config.delivery === "preview" }, { headers: { "cache-control": "no-store" } });
}

export async function POST(request: Request) {
  const auth = await authorize();
  if (auth instanceof Response) return auth;
  const { config, user } = auth;
  if (!validJsonOrigin(request, config)) return Response.json({ error: "Open the Hub directly to manage invitations." }, { status: 403 });
  const body = await readAuthJson(request);
  if (!body) return Response.json({ error: "Invalid invitation form." }, { status: 400 });

  if (body.action === "resend" || body.action === "revoke") {
    const access = typeof body.userId === "string" ? accessForUserId(body.userId) : undefined;
    if (!access || access.revokedAt) return Response.json({ error: "This account does not have an active invitation." }, { status: 404 });
    if (body.action === "revoke") {
      if (access.userId === user.id || access.userId === BOOTSTRAP_USER_ID) return Response.json({ error: "You cannot revoke your own account or the initial administrator here." }, { status: 403 });
      if (!revokeEmailAccess(access)) return Response.json({ error: "Access has already been revoked." }, { status: 409 });
      return Response.json({ message: "Access revoked. Existing sign-ins have been invalidated." });
    }
    if (access.joinedAt) return Response.json({ error: "This member has joined. They can request a code on the sign-in page." }, { status: 409 });
    const delivery = await sendEmailCode(access, config);
    if (delivery === "cooldown") return Response.json({ error: "Wait one minute before resending." }, { status: 429 });
    if (delivery === "failed") return Response.json({ error: "Email delivery failed. Check the email configuration before retrying." }, { status: 502 });
    return Response.json({ message: config.delivery === "preview" ? "Invitation resent to the demo inbox in your terminal." : "Invitation email requested again." });
  }

  if (body.action !== "invite") return Response.json({ error: "Choose an invitation action." }, { status: 400 });
  const email = allowedEmail(body.email, config);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const department = typeof body.department === "string" ? body.department.trim() : "";
  if (!email || !name || name.length > 100 || !(ORGANIZATION_DEPARTMENTS as readonly string[]).includes(department)) {
    return Response.json({ error: config.delivery === "preview" ? "Enter a name, a .test email address, and a department." : "Enter a name, a valid email address, and a department." }, { status: 400 });
  }
  const created = createInvitation({ email, name, department, invitedBy: user.id });
  if (created.status !== "created") {
    const error = created.status === "legacy" ? "This address already has a legacy Hub account. Do not create a duplicate; contact the Hub administrator about migration."
      : created.status === "revoked" ? "This address was revoked. It cannot be re-invited through this pilot."
        : "This address is already registered. Use Resend if the invitation is pending.";
    return Response.json({ error }, { status: 409 });
  }
  const delivery = await sendEmailCode(created.access, config);
  const message = delivery !== "sent" ? "Invitation saved, but the email wasn’t sent. Check delivery settings and use Resend."
    : config.delivery === "preview" ? "Invitation created. The mock email is in your terminal."
      : "Invitation created and email delivery requested.";
  return Response.json({ message }, { status: 201 });
}
