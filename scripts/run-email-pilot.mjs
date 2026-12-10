import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const [major, minor] = process.versions.node.split(".").map(Number);
if (major !== 22 || minor < 13) {
  console.error("Install Node.js 22.13 or newer in the 22.x line, reopen your terminal, and run npm run dev:email again.");
  process.exit(1);
}

const root = new URL("../", import.meta.url);
const env = {
  ...process.env,
  AUTH_MODE: "email",
  AUTH_SECRET: randomBytes(32).toString("base64url"),
  EMAIL_AUTH_DELIVERY: "preview",
  EMAIL_BOOTSTRAP_ADMIN_EMAIL: "lead@example.test",
  EMAIL_BOOTSTRAP_ADMIN_NAME: "Demo Lead",
  HUB_PUBLIC_URL: "http://127.0.0.1:3100",
  NODE_ENV: "development",
  NEXT_TELEMETRY_DISABLED: "1",
  SQLITE_DB_PATH: fileURLToPath(new URL(".sites-runtime/email-pilot/app.sqlite", root)),
  EVIDENCE_STORAGE: "local",
  LOCAL_EVIDENCE_DIR: fileURLToPath(new URL(".sites-runtime/email-pilot/evidence/", root)),
};

console.info("UIR Hub email pilot: http://127.0.0.1:3100/login (lead@example.test)");
console.info("Mock emails appear here. No messages will be sent.");
const nextCli = fileURLToPath(new URL("node_modules/next/dist/bin/next", root));
const child = spawn(process.execPath, [nextCli, "dev", "--hostname", "127.0.0.1", "--port", "3100"], {
  cwd: fileURLToPath(root), env, stdio: "inherit",
});
child.on("exit", (code) => { process.exitCode = code ?? 0; });
child.on("error", () => { console.error("Could not start the Hub. Run npm ci in this folder first."); process.exitCode = 1; });
