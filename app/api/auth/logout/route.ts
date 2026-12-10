import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { authMode, sessionCookieName } from "../../../auth";

export const runtime = "nodejs";

export async function POST() {
  (await cookies()).set(sessionCookieName(), "", { httpOnly: true, sameSite: "lax", secure: authMode() !== "local" && process.env.NODE_ENV === "production", path: "/", maxAge: 0 });
  redirect("/login");
}
