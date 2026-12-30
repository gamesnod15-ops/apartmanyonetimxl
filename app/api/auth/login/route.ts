import type { NextRequest } from "next/server";
import { AppError, getPool } from "@/app/lib/server/db";
import { handle, json, readBody } from "@/app/lib/server/http";
import { verifyPassword } from "@/app/lib/server/password";
import { clientIp, createSession, limit, setSessionCookie, USER_COLUMNS } from "@/app/lib/server/session";
import { loadState } from "@/app/lib/server/state";
import { emailKey } from "@/app/lib/server/validate";

export async function POST(request: NextRequest) {
  return handle(async () => {
    const body = await readBody(request);
    const key = emailKey(typeof body.email === "string" ? body.email.slice(0, 200) : "");
    const password = typeof body.password === "string" ? body.password.slice(0, 200) : "";
    const db = await getPool();
    const ip = clientIp(request);
    await limit(db, `login-ip:${ip}`, 60, 15);
    await limit(db, `login:${ip}:${key}`, 8, 15);

    const { rows } = await db.query(
      `SELECT ${USER_COLUMNS}, u.password_hash FROM users u WHERE u.email_key = $1`,
      [key]
    );
    if (rows[0]) {
      const { password_hash: hash, ...user } = rows[0];
      if (!(await verifyPassword(password, hash))) throw new AppError("E-posta veya şifre hatalı.", 401);
      await db.query("DELETE FROM rate_events WHERE key = $1", [`login:${ip}:${key}`]);
      const token = await createSession(db, user.id);
      const response = json({ ok: true, user, data: await loadState(db, user) });
      setSessionCookie(response, token);
      return response;
    }

    const request_ = await db.query(
      "SELECT status, password_hash FROM registrations WHERE email_key = $1 AND status <> 'approved' ORDER BY submitted_at DESC LIMIT 1",
      [key]
    );
    if (await verifyPassword(password, request_.rows[0]?.password_hash)) {
      throw new AppError(
        request_.rows[0].status === "pending"
          ? "Kayıt talebiniz yönetim onayı bekliyor. Onaylandığında giriş yapabilirsiniz."
          : "Kayıt talebiniz reddedildi. Ayrıntı için yönetimle iletişime geçin.",
        403
      );
    }
    throw new AppError("E-posta veya şifre hatalı.", 401);
  });
}
