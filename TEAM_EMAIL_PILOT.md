# UIR Motorsports Hub: invite-only team pilot

This adds a separate `AUTH_MODE=email` to the GitHub version of the Hub. It does not replace the Microsoft Entra deployment, move existing data, or depend on a university Entra group. Local email preview sends nothing.

## Try it yourself on Windows

1. Extract the pilot ZIP into a **new folder**. Leave your original `uir-hub-solo-test` folder alone.
2. Open that new folder in PowerShell. Confirm it contains `package.json` and that `node -v` reports Node.js 22.x (22.13 or newer).
3. Run:

   ```powershell
   npm.cmd ci
   npm.cmd run dev:email
   ```

4. Open [http://127.0.0.1:3100/login](http://127.0.0.1:3100/login). Enter `lead@example.test`, click **Send me a code**, then enter the code shown in PowerShell.
5. In **Team → Invite a student**, enter a name, `student-a@example.test`, and **Powertrain**. Click **Send invitation**. Invite `student-b@example.test` the same way.
6. Open an InPrivate window or another browser. Sign in with a student's demo email and the code sent to the mock inbox. Use separate browser profiles if you want both students signed in at once.
7. As Demo Lead, create one Powertrain record and two tasks from **Tasks → Create a task**. Choose the same **Document** for both, then give each student their own task and **Deadline**. If an assignee is missing, have them sign in once and reload the leader's page.
8. As each student, check **My Work** for their own tasks and update a task from **Tasks**. The leader should see both updates after reopening Tasks. The existing Calendar still shows record and review deadlines, not these task milestones.
9. In **Team**, revoke one demo student and confirm its open session can no longer load the workspace. Saved work remains in the database.

The demo uses port **3100**, so the original Hub on port 3000 can stay open. It writes only to the extracted folder's `.sites-runtime/email-pilot`. Do not forward ports, use a tunnel, or enter real email addresses or evidence in this demo.

## Set up real email delivery

Use an account controlled by the team and agree on a backup maintainer. Select one host that runs a Node.js process over HTTPS with a persistent data volume and backups. Use a fresh pilot database and file directory. The host's HTTPS address is sufficient for the site itself; a service such as Resend may separately require the team to verify a sender domain. Students use the addresses they already have.

1. Create a dedicated [Supabase](https://supabase.com/dashboard) project for the pilot's authentication. The Hub keeps its own SQLite database; this setup does not move records to Supabase.
2. In [Supabase Auth configuration](https://supabase.com/docs/guides/auth/general-configuration), enable Email, keep email confirmation enabled, and disable public sign-ups and anonymous users. Do not enable another provider. Use only the Hub to create pilot member accounts. The Hub pre-provisions login identities server-side with discarded random credentials, then requires inbox-code verification before it issues a Hub session.
3. In **Authentication → URL Configuration**, set **Site URL** to the exact HTTPS origin the students will open. Keep redirects specific to the Hub. In the Email provider, set email OTP length to **6** and expiry to **600 seconds**. Keep the provider's send cooldown at least 60 seconds and configure reasonable provider and ingress rate limits.
4. Enable [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) so delivery works for external recipients. [Resend's Supabase SMTP guide](https://resend.com/docs/send-with-supabase-smtp) describes sender-domain verification and SMTP settings. You can use another authorized SMTP service. Do not use the university's sender address without permission.
5. In [Auth email templates](https://supabase.com/docs/guides/auth/auth-email-templates), set the **Magic link or OTP** subject to **Your UIR Motorsports Hub sign-in code**. Use both the login link and the code as below. The same template works for invitations and later sign-ins. Do not include an auth token in the URL or use the confirmation link in place of the code.

   ```html
   <h2>UIR Motorsports Documentation Hub</h2>
   <p>You’re receiving this because your team invited you or you requested a sign-in code.</p>
   <p><a href="{{ .SiteURL }}/login">Open the Hub</a> and sign in using this email address.</p>
   <p>Your one-time code is <strong>{{ .Token }}</strong>. It expires in 10 minutes.</p>
   <p>Do not share this code. If you weren’t expecting this email, you can ignore it.</p>
   ```

6. Configure the **pilot host's server environment**. The examples below are placeholders; do not paste them as real keys or put real values in GitHub, email, or browser code. Use a newly generated high-entropy `AUTH_SECRET` of at least 32 characters. Keep the Supabase secret key only on the backend, and the SMTP key in Supabase's SMTP settings.

   | Setting | Purpose |
   |---|---|
   | `AUTH_MODE=email` | Select invite-only email sign-in |
   | `EMAIL_AUTH_DELIVERY=supabase` | Use Supabase Auth and its configured SMTP |
   | `HUB_PUBLIC_URL=https://hub.example.org` | Exact public HTTPS origin, with no path |
   | `EMAIL_BOOTSTRAP_ADMIN_EMAIL` | Address of the first administrator; must be their own inbox |
   | `EMAIL_BOOTSTRAP_ADMIN_NAME` | First administrator's display name |
   | `AUTH_SECRET` | Server-only session signing secret |
   | `SUPABASE_URL` | Supabase project HTTPS URL |
   | `SUPABASE_PUBLISHABLE_KEY` | Supabase project publishable key |
   | `SUPABASE_SECRET_KEY` | Server-only Supabase secret key |
   | `SQLITE_DB_PATH` | Database file on the persistent data volume |
   | `EVIDENCE_STORAGE=local` | Store files on a private host volume for the pilot |
   | `LOCAL_EVIDENCE_DIR` | Evidence directory on that volume, outside the web root |

7. Run the existing production build/start commands using Node 22 on the host. Open **/login** using the public HTTPS URL and request a code for the bootstrap address. Only after signing in can the administrator invite other people from **Team**. Use a fresh Supabase Auth project: an identity already created outside the Hub is not automatically bound to an invitation.
8. Before inviting the team, use your own inbox and one consenting teammate. Check actual delivery (including spam), sign-in/re-send, clearances with dummy records, task updates, access after revocation, and backup/restore. Do not import university records or evidence into an external service unless the team has approval to move that data. Existing Entra/demonstration user IDs and assignments are **not** migrated by this pilot.

### Clearance model for the pilot

| Who | What they can do |
|---|---|
| Invited member | Work in their assigned department and on records or tasks explicitly shared with them |
| Department head or leader | Access and approve work in their assigned scope, according to the existing Hub hierarchy |
| Team Leader / Deputy / Admin | Invite and revoke members, assign roles/departments, and manage the shared workspace |

Records without a department are treated as shared. Put restricted documents in their correct department, and only assign them to people who should see them. Evidence follows the parent record's access. Revoke a departing member from **Team** and reassign their tasks and pending approvals. This pilot does not yet support changing an invited address, reactivating a revoked account, or replacing the first administrator in the web interface; plan ownership transfer with the maintainer.

### Verification

`npm run test:email` uses an isolated localhost instance with mock email. It checks invitation and first sign-in, ignored uninvited addresses, wrong/expired/reused codes, two accounts updating distinct tasks on a shared record, department evidence access, and revocation. Real SMTP delivery still requires a live test with the team's configuration.
