import { eq } from "drizzle-orm";
import { evidence, records } from "../../../../db/schema";
import { requireApiUser } from "../../../auth";
import { getEvidenceStorage } from "../../_lib/evidenceStorage";
import { canViewRecord } from "../../_lib/hierarchy";

export const runtime = "nodejs";

async function database() {
  const { getDb } = await import("../../../../db");
  return getDb();
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiUser();
  if (auth instanceof Response) return auth;
  const { id } = await context.params;
  const db = await database();
  const [item] = await db
    .select()
    .from(evidence)
    .where(eq(evidence.id, id))
    .limit(1);
  if (!item || item.deletedAt) return new Response("Evidence not found", { status: 404 });
  const [record] = await db.select().from(records).where(eq(records.id, item.recordId)).limit(1);
  if (!record || !canViewRecord(auth, record)) return new Response("Evidence not found", { status: 404 });

  const object = await getEvidenceStorage().get(item.objectKey);
  if (!object) return new Response("Stored file not found", { status: 404 });

  const canPreview = ["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp", "text/plain"].includes(item.contentType);
  const safeFilename = item.filename.replace(/[^\w. -]/g, "_");
  return new Response(object.body, {
    headers: {
      "content-type": canPreview ? item.contentType : "application/octet-stream",
      "content-length": String(object.size ?? item.size),
      "content-disposition": `${canPreview ? "inline" : "attachment"}; filename="${safeFilename}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
