import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const root = new URL("../", import.meta.url);
const nextCli = fileURLToPath(new URL("node_modules/next/dist/bin/next", root));

async function unusedPort() {
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  return port;
}

async function waitFor(predicate, message, timeout = 40_000) {
  const end = Date.now() + timeout;
  do {
    const result = await predicate();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 125));
  } while (Date.now() < end);
  throw new Error(message);
}

test("local email pilot: invitation, shared tasks, department boundaries, and revocation", { timeout: 175_000 }, async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "uir-email-test-"));
  const port = await unusedPort();
  const origin = `http://127.0.0.1:${port}`;
  const database = join(tmp, "app.sqlite");
  const child = spawn(process.execPath, [nextCli, "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: fileURLToPath(root),
    env: { ...process.env, NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1",
      AUTH_MODE: "email", AUTH_SECRET: randomBytes(32).toString("base64url"), HUB_PUBLIC_URL: origin,
      EMAIL_AUTH_DELIVERY: "preview", EMAIL_BOOTSTRAP_ADMIN_EMAIL: "lead@example.test", EMAIL_BOOTSTRAP_ADMIN_NAME: "Demo Lead",
      SQLITE_DB_PATH: database, EVIDENCE_STORAGE: "local", LOCAL_EVIDENCE_DIR: join(tmp, "evidence"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk.toString(); });
  child.stderr.on("data", (chunk) => { output += chunk.toString(); });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      await Promise.race([
        new Promise((resolve) => child.once("exit", resolve)),
        new Promise((resolve) => setTimeout(resolve, 3000).unref()),
      ]);
    }
    // Only the fresh mkdtemp directory owned by this test is removed.
    await rm(tmp, { recursive: true, force: true });
  });

  await waitFor(async () => {
    if (child.exitCode !== null) throw new Error(output);
    return fetch(`${origin}/login`, { signal: AbortSignal.timeout(2000) }).then((response) => response.ok).catch(() => false);
  }, "The localhost pilot did not start.");
  assert.match(await (await fetch(`${origin}/login`)).text(), /Sign in with email/);

  async function call(path, { method = "GET", cookie = "", data, form, expected = 200 } = {}) {
    const headers = { origin, ...(cookie ? { cookie } : {}), ...(data !== undefined ? { "content-type": "application/json" } : {}) };
    const response = await fetch(`${origin}${path}`, { method, headers, body: form || (data === undefined ? undefined : JSON.stringify(data)) });
    const body = await response.text();
    assert.equal(response.status, expected, `${method} ${path}: ${body.slice(0, 400)}`);
    return { body, json: response.headers.get("content-type")?.includes("application/json") ? JSON.parse(body) : undefined,
      cookie: response.headers.get("set-cookie")?.split(";")[0] };
  }
  async function inbox(email, from = 0) {
    return waitFor(() => output.slice(from).split("\n").filter((line) => line.includes(`[Hub demo inbox] ${email} |`))
      .at(-1)?.match(/Code: (\d{6})/)?.[1], `No demo mail for ${email}.`);
  }
  const post = (path, data, cookie, expected = 200) => call(path, { method: "POST", data, cookie, expected });
  const patch = (path, data, cookie, expected = 200) => call(path, { method: "PATCH", data, cookie, expected });
  const request = (email, expected = 202) => post("/api/auth/email/request", { email }, "", expected);
  const verify = (email, code, expected = 200) => post("/api/auth/email/verify", { email, code }, "", expected);
  const adminEmail = "lead@example.test";
  const firstEmail = "power-a@example.test";
  const secondEmail = "power-b@example.test";
  const outsiderEmail = "outsider@example.test";

  await post("/api/auth/login", { userId: "local-admin" }, "", 403);
  const deniedOrigin = await fetch(`${origin}/api/auth/email/request`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: adminEmail }) });
  assert.equal(deniedOrigin.status, 403);
  await request("student@example.org", 400);
  assert.deepEqual((await request(outsiderEmail)).json, (await request(adminEmail)).json);
  await verify(outsiderEmail, "000000", 401);
  const adminCode = await inbox(adminEmail);
  const { cookie: admin } = await verify(adminEmail, adminCode);
  assert.match(admin, /^uir_email_session=/);
  await verify(adminEmail, adminCode, 401);
  assert.doesNotMatch(output, /\[Hub demo inbox\] outsider@example\.test/);

  await post("/api/users/invitations", { action: "invite", email: firstEmail, name: "Student A", department: "Powertrain" }, admin, 201);
  await post("/api/users/invitations", { action: "invite", email: secondEmail, name: "Student B", department: "Powertrain" }, admin, 201);
  await post("/api/users/invitations", { action: "invite", email: "POWER-A@example.test", name: "Duplicate", department: "Powertrain" }, admin, 409);
  const initialList = (await call("/api/users/invitations", { cookie: admin })).json.invitations;
  const firstId = initialList.find((row) => row.email === firstEmail).userId;
  const secondId = initialList.find((row) => row.email === secondEmail).userId;
  const firstCode = await inbox(firstEmail);
  const secondCode = await inbox(secondEmail);
  const { cookie: studentA } = await verify(firstEmail, firstCode);
  const { cookie: studentB } = await verify(secondEmail, secondCode);
  const team = (await call("/api/users", { cookie: admin })).json.users;
  assert.ok(team.find((person) => person.id === firstId)?.departments.includes("Powertrain"));
  assert.ok(!team.some((person) => person.id === "local-admin"));
  assert.ok((await call("/api/users/invitations", { cookie: admin })).json.invitations.find((row) => row.userId === firstId).joinedAt);
  await call("/api/users/invitations", { cookie: studentA, expected: 403 });

  const projectId = (await call("/api/projects", { cookie: admin })).json.projects[0].id;
  const recordInput = { projectId, type: "Design Decision", system: "HOPE" };
  const shared = (await post("/api/records", { ...recordInput, title: "Pilot powertrain design", department: "Powertrain" }, admin, 201)).json.record;
  const privateRecord = (await post("/api/records", { ...recordInput, title: "Pilot finance record", department: "Finance" }, admin, 201)).json.record;
  for (const student of [studentA, studentB]) {
    const records = (await call("/api/records", { cookie: student })).json.records;
    assert.ok(records.some((record) => record.id === shared.id));
    assert.ok(!records.some((record) => record.id === privateRecord.id));
  }

  const milestone = new Date(Date.now() + 86400000).toISOString();
  const firstTask = (await post("/api/tasks", { projectId, recordId: shared.id, title: "Powertrain milestone A", dueAt: milestone, assignedToUserId: firstId, department: "Powertrain" }, admin, 201)).json.task;
  const secondTask = (await post("/api/tasks", { projectId, recordId: shared.id, title: "Powertrain milestone B", dueAt: milestone, assignedToUserId: secondId, department: "Powertrain" }, admin, 201)).json.task;
  await patch(`/api/tasks/${firstTask.id}`, { status: "Done" }, studentA);
  await patch(`/api/tasks/${secondTask.id}`, { status: "In progress" }, studentB);
  const tasks = (await call("/api/tasks", { cookie: admin })).json.tasks;
  assert.equal(tasks.find((task) => task.id === firstTask.id).status, "Done");
  assert.equal(tasks.find((task) => task.id === secondTask.id).status, "In progress");

  async function upload(recordId, name) {
    const form = new FormData();
    form.set("recordId", recordId);
    form.set("file", new File(["Dummy pilot evidence."], name, { type: "text/plain" }));
    return (await call("/api/evidence", { method: "POST", form, cookie: admin, expected: 201 })).json.evidence;
  }
  const publicToDepartment = await upload(shared.id, "powertrain.txt");
  const financeOnly = await upload(privateRecord.id, "finance.txt");
  await call(`/api/evidence/${publicToDepartment.id}`, { cookie: studentA });
  await call(`/api/evidence/${financeOnly.id}`, { cookie: studentA, expected: 404 });
  await call(`/api/evidence?recordId=${privateRecord.id}`, { cookie: studentA, expected: 404 });

  // Clearance changes take effect on an existing session without a new code.
  await post("/api/users", { id: firstId, displayName: "Student A", email: firstEmail, role: "member",
    roles: ["member"], departments: ["Finance"], positions: [] }, admin);
  await call(`/api/evidence/${financeOnly.id}`, { cookie: studentA });
  await call(`/api/evidence/${publicToDepartment.id}`, { cookie: studentA, expected: 404 });

  // Exercise expiration and attempt limits against this isolated demo database
  // without waiting ten minutes or requesting codes from a live provider.
  await post("/api/users/invitations", { action: "invite", email: "timer@example.test", name: "Timer demo", department: "Powertrain" }, admin, 201);
  const timer = await inbox("timer@example.test");
  const sql = new Database(database);
  try {
    sql.prepare("UPDATE email_challenges SET issued_at = ? WHERE email = ?").run(Date.now() - 11 * 60000, "timer@example.test");
    await verify("timer@example.test", timer, 401);
    const offset = output.length;
    await request("timer@example.test");
    const newerCode = await inbox("timer@example.test", offset);
    const incorrect = newerCode === "000000" ? "999999" : "000000";
    for (let count = 0; count < 5; count++) await verify("timer@example.test", incorrect, 401);
    await verify("timer@example.test", newerCode, 401);
  } finally { sql.close(); }

  await post("/api/users/invitations", { action: "revoke", userId: firstId }, admin);
  await call("/api/tasks", { cookie: studentA, expected: 401 });
  await call("/api/tasks", { cookie: studentB });
  assert.ok(!(await call("/api/users", { cookie: admin })).json.users.some((person) => person.id === firstId));
});
