import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { getDb } from "../../db";
import { emailAccess, emailChallenges, organizationalPositions, userDepartments, userPositions, userRoles, users } from "../../db/schema";
import { isOfficialRole, type AppUser } from "../roles";
import { BOOTSTRAP_USER_ID, EMAIL_CODE_COOLDOWN_MS, EMAIL_CODE_MAX_ATTEMPTS, EMAIL_CODE_TTL_MS, type EmailAuthConfig } from "./config";

type Access = typeof emailAccess.$inferSelect;
type Challenge = typeof emailChallenges.$inferSelect;

export function accessForEmail(email: string): Access | undefined {
  return getDb().select().from(emailAccess).where(eq(emailAccess.email, email)).get();
}

export function accessForUserId(userId: string): Access | undefined {
  return getDb().select().from(emailAccess).where(eq(emailAccess.userId, userId)).get();
}

export function listEmailAccess() {
  return getDb().select({
    userId: emailAccess.userId, email: emailAccess.email, displayName: users.displayName,
    createdAt: emailAccess.createdAt, joinedAt: emailAccess.joinedAt, revokedAt: emailAccess.revokedAt,
  }).from(emailAccess).innerJoin(users, eq(users.id, emailAccess.userId)).all();
}

export function activeEmailUserIds(db = getDb()) {
  return new Set(db.select({ id: emailAccess.userId }).from(emailAccess)
    .where(and(isNotNull(emailAccess.joinedAt), isNotNull(emailAccess.providerUserId), isNull(emailAccess.revokedAt)))
    .all().map(({ id }) => id));
}

export function isAvailable(access: Access, config: EmailAuthConfig) {
  return !access.revokedAt
    && (access.userId !== BOOTSTRAP_USER_ID || Boolean(access.joinedAt) || access.email === config.bootstrapEmail);
}

export function createInvitation(input: { email: string; name: string; department: string; invitedBy: string }) {
  return getDb().transaction((tx) => {
    const existing = tx.select().from(emailAccess).where(eq(emailAccess.email, input.email)).get();
    if (existing) return { status: existing.revokedAt ? "revoked" : "exists" } as const;
    const legacy = tx.select({ id: users.id }).from(users).where(sql`lower(trim(${users.email})) = ${input.email}`).get();
    if (legacy) return { status: "legacy" } as const;
    const userId = randomUUID();
    tx.insert(users).values({ id: userId, email: input.email, displayName: input.name, role: "member" }).run();
    tx.insert(userDepartments).values({ id: randomUUID(), userId, department: input.department }).run();
    if (isOfficialRole(input.department)) tx.insert(userRoles).values({ id: randomUUID(), userId, role: input.department }).run();
    const access = tx.insert(emailAccess).values({ userId, email: input.email, invitedByUserId: input.invitedBy }).returning().get();
    return { status: "created", access } as const;
  });
}

export function bindProviderUser(access: Access, providerUserId: string) {
  if (access.providerUserId) return access.providerUserId === providerUserId;
  return Boolean(getDb().update(emailAccess).set({ providerUserId }).where(and(
    eq(emailAccess.userId, access.userId), isNull(emailAccess.providerUserId), isNull(emailAccess.revokedAt),
  )).returning({ id: emailAccess.userId }).get())
    || accessForEmail(access.email)?.providerUserId === providerUserId;
}

export function accessForCodeRequest(email: string, config: EmailAuthConfig) {
  const access = accessForEmail(email);
  if (access) return isAvailable(access, config) ? access : null;
  if (email !== config.bootstrapEmail) return null;
  return getDb().transaction((tx) => {
    if (tx.select({ id: users.id }).from(users).where(eq(users.id, BOOTSTRAP_USER_ID)).get()
      || tx.select({ id: users.id }).from(users).where(sql`lower(trim(${users.email})) = ${email}`).get()) return null;
    tx.insert(users).values({ id: BOOTSTRAP_USER_ID, email, displayName: config.bootstrapName, role: "admin" }).run();
    return tx.insert(emailAccess).values({ userId: BOOTSTRAP_USER_ID, email }).returning().get();
  });
}

export function issueChallenge(email: string, config: EmailAuthConfig) {
  return getDb().transaction((tx) => {
    const now = Date.now();
    const previous = tx.select().from(emailChallenges).where(eq(emailChallenges.email, email)).get();
    if (previous && now - previous.issuedAt < EMAIL_CODE_COOLDOWN_MS) return null;
    const id = randomUUID();
    const code = config.delivery === "preview" ? randomInt(0, 1000000).toString().padStart(6, "0") : null;
    const values = { id, issuedAt: now, attempts: 0, usedAt: null, previewDigest: code ? codeDigest(email, id, code, config) : null };
    tx.insert(emailChallenges).values({ email, ...values }).onConflictDoUpdate({ target: emailChallenges.email, set: values }).run();
    return { id, code };
  });
}

export function beginAttempt(email: string) {
  return getDb().transaction((tx) => {
    const challenge = tx.select().from(emailChallenges).where(eq(emailChallenges.email, email)).get();
    if (!challenge || challenge.usedAt !== null || Date.now() - challenge.issuedAt >= EMAIL_CODE_TTL_MS || challenge.attempts >= EMAIL_CODE_MAX_ATTEMPTS) return null;
    tx.update(emailChallenges).set({ attempts: challenge.attempts + 1 }).where(eq(emailChallenges.id, challenge.id)).run();
    return challenge;
  });
}

export function checkPreviewCode(challenge: Challenge, code: string, config: EmailAuthConfig) {
  if (config.delivery !== "preview" || !challenge.previewDigest) return false;
  return timingSafeEqual(Buffer.from(challenge.previewDigest, "hex"), Buffer.from(codeDigest(challenge.email, challenge.id, code, config), "hex"));
}

function codeDigest(email: string, id: string, code: string, config: EmailAuthConfig) {
  return createHmac("sha256", config.secret).update(`email-preview:${email}:${id}:${code}`).digest("hex");
}

export function completeEmailSignIn(challenge: Challenge, providerUserId: string, config: EmailAuthConfig) {
  if (Date.now() - challenge.issuedAt >= EMAIL_CODE_TTL_MS) return null;
  return getDb().transaction((tx) => {
    const access = tx.select().from(emailAccess).where(eq(emailAccess.email, challenge.email)).get();
    if (!access || !isAvailable(access, config) || access.providerUserId !== providerUserId) return null;
    const consumed = tx.update(emailChallenges).set({ usedAt: Date.now(), previewDigest: null }).where(and(
      eq(emailChallenges.email, challenge.email), eq(emailChallenges.id, challenge.id), isNull(emailChallenges.usedAt),
    )).returning({ id: emailChallenges.id }).get();
    if (!consumed) return null;
    if (!access.joinedAt) tx.update(emailAccess).set({ joinedAt: new Date().toISOString() }).where(eq(emailAccess.userId, access.userId)).run();
    return access.userId;
  });
}

export function getEmailSessionUser(id: string, email: string): AppUser | null {
  const db = getDb();
  const account = db.select({ user: users, access: emailAccess }).from(emailAccess).innerJoin(users, eq(users.id, emailAccess.userId))
    .where(and(eq(users.id, id), eq(emailAccess.email, email), eq(users.email, email), isNull(emailAccess.revokedAt))).get();
  if (!account?.access.joinedAt || !account.access.providerUserId) return null;
  const roles = db.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, id)).all().map(({ role }) => role).filter(isOfficialRole);
  const departments = db.select({ department: userDepartments.department }).from(userDepartments).where(eq(userDepartments.userId, id)).all().map(({ department }) => department);
  const positions = db.select({
    code: organizationalPositions.code, name: organizationalPositions.name,
    positionType: organizationalPositions.positionType, department: organizationalPositions.department,
  }).from(userPositions).innerJoin(organizationalPositions, eq(userPositions.positionId, organizationalPositions.id))
    .where(and(eq(userPositions.userId, id), eq(organizationalPositions.active, 1))).all();
  const { id: userId, displayName, email: userEmail, role } = account.user;
  const positionRoles = positions.flatMap(({ code }): Array<"Team Leader" | "Deputy Team Leader"> =>
    code === "TEAM_LEADER" ? ["Team Leader"] : code === "DEPUTY_TEAM_LEADER" ? ["Deputy Team Leader"] : []);
  return { id: userId, displayName, email: userEmail, role, roles: [...new Set([...roles, ...positionRoles])], departments, positions };
}

export function revokeEmailAccess(access: Access) {
  return getDb().transaction((tx) => {
    const ended = tx.update(emailAccess).set({ revokedAt: new Date().toISOString() })
      .where(and(eq(emailAccess.userId, access.userId), isNull(emailAccess.revokedAt)))
      .returning({ id: emailAccess.userId }).get();
    if (!ended) return false;
    tx.delete(emailChallenges).where(eq(emailChallenges.email, access.email)).run();
    tx.delete(userPositions).where(eq(userPositions.userId, access.userId)).run();
    return true;
  });
}
