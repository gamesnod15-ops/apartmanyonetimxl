import type { NextRequest } from "next/server";
import { AppError, getPool, transaction, uid } from "@/app/lib/server/db";
import { handle, json, readBody } from "@/app/lib/server/http";
import { hashPassword } from "@/app/lib/server/password";
import { clientIp, limit } from "@/app/lib/server/session";
import { apartmentKey, email, emailKey, integer, oneOf, optional, password, text } from "@/app/lib/server/validate";

export async function POST(request: NextRequest) {
  return handle(async () => {
    const body = await readBody(request);
    const { block, no } = apartmentKey(body);
    const address = email(body);
    const key = emailKey(address);
    const name = text(body, "name", "Ad soyad", 3);
    const values = [
      uid("reg"), block, no, text(body, "ownerName", "Daire sahibi ad soyad", 3),
      integer(body, "residentCount", "Kişi sayısı", 1, 50),
      oneOf(body, "occupancyType", "Oturum türü", ["owner", "tenant"]),
      name, address, key, text(body, "phone", "Telefon", 10, 40),
      optional(body, "vehiclePlate", "Plaka", 20),
      optional(body, "emergencyContactName", "Acil durum kişisi"),
      optional(body, "emergencyContactPhone", "Acil durum telefonu", 40),
      optional(body, "note", "Not", 1000),
    ];
    const secret = password(body);
    const db = await getPool();
    await limit(db, `register:${clientIp(request)}`, 10, 60);
    const hash = await hashPassword(secret);

    await transaction(async (client) => {
      const taken = await client.query("SELECT 1 FROM users WHERE email_key = $1", [key]);
      if (taken.rowCount) throw new AppError("Bu e-posta ile kayıtlı bir hesap var.");
      const { rowCount } = await client.query(
        `INSERT INTO registrations (id, block, no, owner_name, resident_count, occupancy_type, name, email, email_key, phone,
           vehicle_plate, emergency_contact_name, emergency_contact_phone, note, password_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         ON CONFLICT (email_key) WHERE status = 'pending' DO NOTHING`,
        [...values, hash]
      );
      if (!rowCount) throw new AppError("Bu e-posta ile onay bekleyen bir kayıt talebiniz var.");
      await client.query(
        "INSERT INTO notifications (id, title, body, type, audience) VALUES ($1, 'Yeni kayıt talebi', $2, 'system', 'admin')",
        [uid("n"), `${block}-${no} dairesinden ${name} kayıt talebi gönderdi.`]
      );
    });
    return json({ ok: true });
  });
}
