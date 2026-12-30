import { connection, type NextRequest } from "next/server";
import { AppError, getPool } from "@/app/lib/server/db";
import { handle } from "@/app/lib/server/http";
import { currentUser } from "@/app/lib/server/session";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // Never run at build time: this needs the database and the visitor's session.
  await connection();
  return handle(async () => {
    const { id } = await params;
    const db = await getPool();
    const user = await currentUser(db, request);
    if (!user) throw new AppError("Giriş gerekli.", 401);
    const { rows } = await db.query(
      "SELECT photo FROM tickets WHERE id = $1 AND ($2::boolean OR apartment_id = $3)",
      [id, user.role === "admin", user.apartmentId ?? null]
    );
    const match = /^data:(image\/[a-z]+);base64,(.+)$/.exec(rows[0]?.photo ?? "");
    if (!match) throw new AppError("Fotoğraf bulunamadı.", 404);
    return new Response(new Uint8Array(Buffer.from(match[2], "base64")), {
      headers: {
        "Content-Type": match[1],
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}
