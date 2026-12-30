import { connection, type NextRequest } from "next/server";
import { getPool } from "@/app/lib/server/db";
import { handle, json } from "@/app/lib/server/http";
import { currentUser } from "@/app/lib/server/session";
import { loadState } from "@/app/lib/server/state";

export async function GET(request: NextRequest) {
  // Never run at build time: this needs the database and the visitor's session.
  await connection();
  return handle(async () => {
    const db = await getPool();
    const user = await currentUser(db, request);
    if (user) return json({ ok: true, user, data: await loadState(db, user) });
    const { rows } = await db.query("SELECT NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin') AS setup");
    return json({ ok: true, user: null, needsSetup: rows[0].setup });
  });
}
