import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { AppError, getPool, transaction, uid } from "@/app/lib/server/db";
import { handle, json, readBody } from "@/app/lib/server/http";
import { hashPassword } from "@/app/lib/server/password";
import { clientIp, createSession, limit, setSessionCookie, USER_COLUMNS } from "@/app/lib/server/session";
import { loadState } from "@/app/lib/server/state";
import { email, emailKey, password, text } from "@/app/lib/server/validate";

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Creates the first administrator. Needs SETUP_CODE, and stops working once an administrator exists. */
export async function POST(request: NextRequest) {
  return handle(async () => {
    const body = await readBody(request);
    const expected = process.env.SETUP_CODE?.trim();
    if (!expected) throw new AppError("Kurulum kodu (SETUP_CODE) Vercel'de tanımlı değil.", 503);
    const db = await getPool();
    await limit(db, `setup:${clientIp(request)}`, 10, 60);
    if (!timingSafeEqual(digest(text(body, "code", "Kurulum kodu", 1)), digest(expected))) {
      throw new AppError("Kurulum kodu hatalı.", 403);
    }
    const address = email(body);
    const name = text(body, "name", "Ad soyad", 3);
    const hash = await hashPassword(password(body));

    const id = uid("u");
    await transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(724520)");
      const { rowCount } = await client.query("SELECT 1 FROM users WHERE role = 'admin'");
      if (rowCount) throw new AppError("Kurulum daha önce tamamlanmış.", 403);
      await client.query(
        `INSERT INTO users (id, name, role, email, email_key, password_hash, title, avatar_color)
         VALUES ($1, $2, 'admin', $3, $4, $5, 'Site Yöneticisi', 'bg-blue-600')`,
        [id, name, address, emailKey(address), hash]
      );
    });
    const { rows } = await db.query(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = $1`, [id]);
    const token = await createSession(db, id);
    const response = json({ ok: true, user: rows[0], data: await loadState(db, rows[0]) });
    setSessionCookie(response, token);
    return response;
  });
}
