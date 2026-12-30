import { randomInt } from "node:crypto";
import type { NextRequest } from "next/server";
import type { PoolClient } from "pg";
import type { NotificationType, TicketStatus, User } from "../types";
import { AppError, uid } from "./db";
import { hashPassword, temporaryPassword, verifyPassword } from "./password";
import { endOtherSessions, limit } from "./session";
import { VISIBLE_NOTIFICATION } from "./state";
import {
  apartmentKey, date, email, emailKey, integer, oneOf, optional, password, text, textList, type Input,
} from "./validate";

type Context = { db: PoolClient; user: User; input: Input; request: NextRequest };
type Extra = { id?: string; password?: string } | void;
type Action = { role?: User["role"]; run: (context: Context) => Promise<Extra> };

const COLORS = ["bg-blue-500", "bg-sky-500", "bg-indigo-500", "bg-teal-500"];
const pickColor = () => COLORS[randomInt(COLORS.length)];

async function notify(
  db: PoolClient,
  item: {
    title: string;
    body: string;
    type: NotificationType;
    audience: "all" | "admin" | "resident";
    apartmentId?: string;
    blocks?: string[];
  }
) {
  await db.query(
    "INSERT INTO notifications (id, title, body, type, audience, apartment_id, block_filter) VALUES ($1, $2, $3, $4, $5, $6, $7)",
    [uid("n"), item.title, item.body, item.type, item.audience, item.apartmentId ?? null, item.blocks ? JSON.stringify(item.blocks) : null]
  );
}

async function requireApartment(db: PoolClient, id: string) {
  const { rows } = await db.query("SELECT * FROM apartments WHERE id = $1 FOR UPDATE", [id]);
  if (!rows[0]) throw new AppError("Daire bulunamadı.");
  return rows[0];
}

async function requireFreeEmail(db: PoolClient, key: string, exceptUserId = "") {
  const { rowCount } = await db.query("SELECT 1 FROM users WHERE email_key = $1 AND id <> $2", [key, exceptUserId]);
  if (rowCount) throw new AppError("Bu e-posta ile kayıtlı bir hesap var.");
}

async function requireTicket({ db, user, input }: Context) {
  const { rows } = await db.query("SELECT id, title, apartment_id, status FROM tickets WHERE id = $1 FOR UPDATE", [
    text(input, "ticketId", "Arıza kaydı", 1),
  ]);
  if (!rows[0] || (user.role !== "admin" && rows[0].apartment_id !== user.apartmentId)) {
    throw new AppError("Arıza kaydı bulunamadı.", 404);
  }
  return rows[0];
}

async function requireOpenPayment({ db, user, input }: Context) {
  const { rows } = await db.query("SELECT * FROM payments WHERE id = $1 FOR UPDATE", [
    text(input, "paymentId", "Ödeme", 1),
  ]);
  if (!rows[0] || (user.role !== "admin" && rows[0].apartment_id !== user.apartmentId)) {
    throw new AppError("Ödeme kaydı bulunamadı.", 404);
  }
  if (rows[0].paid_at) throw new AppError("Bu ödeme zaten onaylanmış.");
  return rows[0];
}

async function requirePendingRegistration({ db, input }: Context) {
  const { rows } = await db.query("SELECT * FROM registrations WHERE id = $1 FOR UPDATE", [
    text(input, "requestId", "Kayıt talebi", 1),
  ]);
  if (!rows[0]) throw new AppError("Kayıt talebi bulunamadı.");
  if (rows[0].status !== "pending") throw new AppError("Bu talep daha önce sonuçlandırılmış.");
  return rows[0];
}

const STATUS_LABELS: Record<TicketStatus, string> = {
  pending: "Beklemede",
  in_progress: "İşleme Alındı",
  resolved: "Çözüldü",
};

const PAYMENT_METHODS = ["Havale / EFT", "Nakit", "Diğer"] as const;

export const actions: Record<string, Action> = {
  updateProfile: {
    async run({ db, user, input }) {
      const address = email(input);
      await requireFreeEmail(db, emailKey(address), user.id);
      await db.query("UPDATE users SET name = $2, email = $3, email_key = $4, phone = $5 WHERE id = $1", [
        user.id, text(input, "name", "Ad soyad", 3), address, emailKey(address), text(input, "phone", "Telefon", 0, 40),
      ]);
    },
  },

  changePassword: {
    async run({ db, user, input, request }) {
      const next = password(input, "newPassword");
      const { rows } = await db.query("SELECT password_hash FROM users WHERE id = $1", [user.id]);
      const current = typeof input.currentPassword === "string" ? input.currentPassword.slice(0, 200) : "";
      if (!(await verifyPassword(current, rows[0].password_hash))) throw new AppError("Mevcut şifreniz hatalı.");
      await db.query("UPDATE users SET password_hash = $2 WHERE id = $1", [user.id, await hashPassword(next)]);
      await endOtherSessions(db, request, user.id);
    },
  },

  resetPassword: {
    role: "admin",
    async run({ db, input }) {
      const temporary = temporaryPassword();
      const { rows } = await db.query(
        "UPDATE users SET password_hash = $2 WHERE id = $1 AND role = 'resident' RETURNING id",
        [text(input, "userId", "Sakin", 1), await hashPassword(temporary)]
      );
      if (!rows[0]) throw new AppError("Sakin bulunamadı.");
      await db.query("DELETE FROM sessions WHERE user_id = $1", [rows[0].id]);
      return { password: temporary };
    },
  },

  approveRegistration: {
    role: "admin",
    async run(context) {
      const { db, input } = context;
      const request = await requirePendingRegistration(context);
      await requireFreeEmail(db, request.email_key);
      const apartmentId = `${request.block}-${request.no}`;
      await db.query(
        `INSERT INTO apartments (id, block, no, owner_name, resident_count) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO UPDATE SET owner_name = EXCLUDED.owner_name,
           resident_count = GREATEST(apartments.resident_count, EXCLUDED.resident_count)`,
        [apartmentId, request.block, request.no, request.owner_name, request.resident_count]
      );
      await db.query(
        `INSERT INTO users (id, name, role, email, email_key, password_hash, phone, apartment_id, title, avatar_color)
         VALUES ($1, $2, 'resident', $3, $4, $5, $6, $7, $8, $9)`,
        [uid("u"), request.name, request.email, request.email_key, request.password_hash, request.phone, apartmentId,
          request.occupancy_type === "owner" ? "Malik" : "Kiracı", pickColor()]
      );
      await db.query(
        "UPDATE registrations SET status = 'approved', reviewed_at = now(), review_note = $2, password_hash = NULL WHERE id = $1",
        [request.id, optional(input, "reviewNote", "Not", 500)]
      );
      await notify(db, {
        title: "Kaydınız onaylandı",
        body: `${request.name} için hesap açıldı. Apartman uygulamasına hoş geldiniz.`,
        type: "system", audience: "resident", apartmentId,
      });
    },
  },

  rejectRegistration: {
    role: "admin",
    async run(context) {
      const request = await requirePendingRegistration(context);
      await context.db.query(
        "UPDATE registrations SET status = 'rejected', reviewed_at = now(), review_note = $2 WHERE id = $1",
        [request.id, text(context.input, "reviewNote", "Reddetme nedeni", 3, 500)]
      );
    },
  },

  createTicket: {
    async run({ db, user, input }) {
      const apartmentId = user.role === "admin" ? text(input, "apartmentId", "Daire", 1) : user.apartmentId;
      if (!apartmentId) throw new AppError("Arıza kaydı için daire seçmelisiniz.");
      await requireApartment(db, apartmentId);
      const photo = input.photo ?? null;
      if (photo !== null) {
        if (typeof photo !== "string" || !/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(photo)) {
          throw new AppError("Fotoğraf JPG, PNG, WebP veya GIF olmalı.");
        }
        if (photo.length > 1_300_000) throw new AppError("Fotoğraf boyutu en fazla 900 KB olabilir.");
      }
      const id = uid("t");
      const title = text(input, "title", "Arıza başlığı", 5);
      await db.query(
        `INSERT INTO tickets (id, apartment_id, title, description, category, location, priority, photo)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, apartmentId, title, text(input, "description", "Açıklama", 10, 4000), text(input, "category", "Kategori", 1, 50),
          optional(input, "location", "Konum"), oneOf(input, "priority", "Öncelik", ["low", "medium", "high"]), photo]
      );
      await db.query("UPDATE apartments SET rights_used = rights_used + 1 WHERE id = $1 AND rights_used < rights_total", [apartmentId]);
      await notify(db, user.role === "admin"
        ? { title: "Yeni arıza kaydı", body: `${apartmentId} dairesi için "${title}" kaydı oluşturuldu.`, type: "ticket", audience: "resident", apartmentId }
        : { title: "Yeni arıza kaydı", body: `${apartmentId} dairesinden "${title}" arızası bildirildi.`, type: "ticket", audience: "admin" });
      return { id };
    },
  },

  addTicketMessage: {
    async run(context) {
      const { db, user, input } = context;
      const ticket = await requireTicket(context);
      await db.query("INSERT INTO ticket_messages (id, ticket_id, author_id, author_name, text) VALUES ($1, $2, $3, $4, $5)", [
        uid("tm"), ticket.id, user.id, user.name, text(input, "text", "Mesaj", 1, 2000),
      ]);
      const started = user.role === "admin" && ticket.status === "pending";
      await db.query("UPDATE tickets SET updated_at = now(), status = $2 WHERE id = $1", [
        ticket.id, started ? "in_progress" : ticket.status,
      ]);
      await notify(db, {
        title: "Arıza kaydına yeni mesaj",
        body: `${ticket.title} kaydına yeni bir mesaj eklendi.`,
        type: "ticket",
        ...(user.role === "admin"
          ? { audience: "resident" as const, apartmentId: ticket.apartment_id }
          : { audience: "admin" as const }),
      });
    },
  },

  updateTicketStatus: {
    role: "admin",
    async run(context) {
      const { db, input } = context;
      const ticket = await requireTicket(context);
      const status = oneOf(input, "status", "Durum", ["pending", "in_progress", "resolved"]);
      await db.query("UPDATE tickets SET status = $2, assigned_to = $3, updated_at = now() WHERE id = $1", [
        ticket.id, status, optional(input, "assignedTo", "Görevli"),
      ]);
      if (status !== ticket.status) {
        await notify(db, {
          title: "Arıza durumu güncellendi",
          body: `"${ticket.title}" kaydınız "${STATUS_LABELS[status]}" olarak güncellendi.`,
          type: "ticket", audience: "resident", apartmentId: ticket.apartment_id,
        });
      }
    },
  },

  /** The resident says they paid. Only the management can mark a payment as paid. */
  reportPayment: {
    role: "resident",
    async run(context) {
      const payment = await requireOpenPayment(context);
      if (payment.reported_at) throw new AppError("Bu ödemeyi zaten bildirdiniz. Yönetim onayı bekleniyor.");
      const method = oneOf(context.input, "method", "Ödeme yöntemi", PAYMENT_METHODS);
      await context.db.query("UPDATE payments SET reported_at = now(), method = $2 WHERE id = $1", [payment.id, method]);
      await notify(context.db, {
        title: "Ödeme bildirimi",
        body: `${payment.apartment_id} dairesi ${payment.period} aidatını ödediğini bildirdi (${method}). Onayınız bekleniyor.`,
        type: "payment", audience: "admin",
      });
    },
  },

  confirmPayment: {
    role: "admin",
    async run(context) {
      const payment = await requireOpenPayment(context);
      await context.db.query("UPDATE payments SET paid_at = now(), method = COALESCE(method, 'Yönetim kaydı') WHERE id = $1", [payment.id]);
      await notify(context.db, {
        title: "Ödemeniz onaylandı", body: `${payment.period} aidat ödemeniz yönetim tarafından onaylandı.`,
        type: "payment", audience: "resident", apartmentId: payment.apartment_id,
      });
    },
  },

  addPayment: {
    role: "admin",
    async run({ db, input }) {
      const apartment = await requireApartment(db, text(input, "apartmentId", "Daire", 1));
      const period = text(input, "period", "Dönem bilgisi", 1, 60);
      const amount = input.amount;
      if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) {
        throw new AppError("Tutar 0'dan büyük olmalıdır.");
      }
      const id = uid("pay");
      await db.query(
        `INSERT INTO payments (id, apartment_id, period, amount, due_date, invoice_no)
         VALUES ($1, $2, $3, $4, $5, 'AID-' || extract(year FROM now()) || '-' || lpad(nextval('invoice_seq')::text, 4, '0'))`,
        [id, apartment.id, period, Math.round(amount * 100) / 100, date(input, "dueDate", "Son ödeme tarihi")]
      );
      await notify(db, {
        title: "Yeni aidat borcu", body: `${apartment.id} dairesine ${period} için ${amount} TL borç tanımlandı.`,
        type: "payment", audience: "resident", apartmentId: apartment.id,
      });
      return { id };
    },
  },

  sendPaymentReminder: {
    role: "admin",
    async run({ db, input }) {
      const { id } = await requireApartment(db, text(input, "apartmentId", "Daire", 1));
      await limit(db, `reminder:${id}`, 3, 60 * 24);
      await notify(db, {
        title: "Aidat hatırlatması", body: `${id} dairesi için ödenmemiş aidatınız bulunuyor.`,
        type: "payment", audience: "resident", apartmentId: id,
      });
    },
  },

  markNotificationsRead: {
    async run({ db, user, input }) {
      const id = input.notificationId === undefined ? null : text(input, "notificationId", "Bildirim", 1);
      await db.query(
        `INSERT INTO notification_reads (user_id, notification_id)
         SELECT $3, n.id FROM notifications n WHERE ${VISIBLE_NOTIFICATION} AND ($4::text IS NULL OR n.id = $4)
         ON CONFLICT DO NOTHING`,
        [user.role === "admin", user.apartmentId ?? null, user.id, id]
      );
    },
  },

  transferRights: {
    role: "resident",
    async run({ db, user, input }) {
      const toId = text(input, "toApartmentId", "Hedef daire", 1);
      const count = integer(input, "count", "Hak sayısı", 1, 100);
      if (!user.apartmentId) throw new AppError("Daire bulunamadı.");
      if (toId === user.apartmentId) throw new AppError("Haklarınızı kendi dairenize devredemezsiniz.");
      // Lock both rows in a fixed order so two opposite transfers cannot deadlock.
      const { rows } = await db.query("SELECT * FROM apartments WHERE id = ANY($1) ORDER BY id FOR UPDATE", [[user.apartmentId, toId]]);
      const from = rows.find((row) => row.id === user.apartmentId);
      if (!from || !rows.some((row) => row.id === toId)) throw new AppError("Hedef daire bulunamadı.");
      if (from.rights_total - from.rights_used < count) throw new AppError("Yeterli kullanılabilir hakkınız yok.");
      await db.query("UPDATE apartments SET rights_used = rights_used + $2 WHERE id = $1", [from.id, count]);
      await db.query("UPDATE apartments SET rights_total = rights_total + $2 WHERE id = $1", [toId, count]);
      await db.query("INSERT INTO transfers (id, from_apartment_id, to_apartment_id, count, note) VALUES ($1, $2, $3, $4, $5)", [
        uid("tr"), from.id, toId, count, text(input, "note", "Not", 0, 500),
      ]);
      await notify(db, {
        title: "Arıza hakkı devri", body: `${from.id} dairesi size ${count} adet arıza hakkı devretti.`,
        type: "system", audience: "resident", apartmentId: toId,
      });
    },
  },

  updateRights: {
    role: "admin",
    async run({ db, input }) {
      const { id } = await requireApartment(db, text(input, "apartmentId", "Daire", 1));
      await db.query("UPDATE apartments SET rights_total = GREATEST(rights_used, $2) WHERE id = $1", [
        id, integer(input, "total", "Arıza hakkı", 0, 1000),
      ]);
    },
  },

  addPackage: {
    role: "admin",
    async run({ db, user, input }) {
      const { id: apartmentId } = await requireApartment(db, text(input, "apartmentId", "Daire", 1));
      const courier = text(input, "courier", "Kargo firması", 1, 100);
      const code = String(randomInt(1000, 10000));
      const id = uid("pk");
      await db.query(
        "INSERT INTO packages (id, apartment_id, courier, code, description, received_by) VALUES ($1, $2, $3, $4, $5, $6)",
        [id, apartmentId, courier, code, text(input, "description", "Açıklama", 0, 300) || "Kargo", user.name]
      );
      await notify(db, {
        title: "Kargonuz güvenlikte", body: `${courier} paketiniz güvenliğe teslim edildi. Teslim kodu: ${code}`,
        type: "package", audience: "resident", apartmentId,
      });
      return { id };
    },
  },

  deliverPackage: {
    async run({ db, user, input }) {
      const { rows } = await db.query("SELECT * FROM packages WHERE id = $1 FOR UPDATE", [text(input, "packageId", "Kargo", 1)]);
      const item = rows[0];
      if (!item || (user.role !== "admin" && item.apartment_id !== user.apartmentId)) {
        throw new AppError("Kargo kaydı bulunamadı.", 404);
      }
      if (item.delivered_at) throw new AppError("Bu kargo zaten teslim edilmiş.");
      if (text(input, "code", "Teslim kodu", 1) !== item.code) throw new AppError("Teslim kodu hatalı.");
      await db.query("UPDATE packages SET delivered_at = now() WHERE id = $1", [item.id]);
      await notify(db, {
        title: "Kargo teslim edildi", body: `${item.courier} paketi teslim alındı olarak işaretlendi.`,
        type: "package", audience: "resident", apartmentId: item.apartment_id,
      });
    },
  },

  vote: {
    async run({ db, user, input }) {
      const { rows } = await db.query("SELECT options, ends_at <= now() AS ended FROM polls WHERE id = $1", [text(input, "pollId", "Anket", 1)]);
      const optionId = text(input, "optionId", "Seçenek", 1);
      if (!rows[0]?.options.some((option: { id: string }) => option.id === optionId)) throw new AppError("Anket bulunamadı.");
      if (rows[0].ended) throw new AppError("Bu anket sona erdi.");
      const { rowCount } = await db.query("INSERT INTO poll_votes VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [input.pollId, user.id, optionId]);
      if (!rowCount) throw new AppError("Bu ankette zaten oy kullandınız.");
    },
  },

  createPoll: {
    role: "admin",
    async run({ db, input }) {
      const question = text(input, "question", "Soru", 5, 300);
      const options = textList(input, "options", "Seçenek", 2).map((label) => ({ id: uid("po"), label }));
      await db.query("INSERT INTO polls (id, question, description, options, ends_at) VALUES ($1, $2, $3, $4, $5)", [
        uid("p"), question, text(input, "description", "Açıklama", 0, 1000), JSON.stringify(options), date(input, "endsAt", "Bitiş tarihi"),
      ]);
      await notify(db, { title: "Yeni anket açıldı", body: question, type: "poll", audience: "all" });
    },
  },

  createAnnouncement: {
    role: "admin",
    async run({ db, input }) {
      const title = text(input, "title", "Duyuru başlığı", 5);
      const blocks = textList(input, "blocks", "Blok", 1);
      await db.query("INSERT INTO announcements (id, title, body, category, important, blocks) VALUES ($1, $2, $3, $4, $5, $6)", [
        uid("a"), title, text(input, "body", "Duyuru içeriği", 15, 5000),
        oneOf(input, "category", "Kategori", ["genel", "bakim", "toplanti", "finans", "guvenlik"]),
        input.important === true, JSON.stringify(blocks),
      ]);
      await notify(db, { title: "Yeni duyuru", body: title, type: "announcement", audience: "all", blocks });
    },
  },

  rsvp: {
    async run({ db, user, input }) {
      const id = text(input, "meetingId", "Toplantı", 1);
      const { rows } = await db.query("SELECT date < now() AS past FROM meetings WHERE id = $1", [id]);
      if (!rows[0]) throw new AppError("Toplantı bulunamadı.");
      if (rows[0].past) throw new AppError("Bu toplantı geçmişte kaldı.");
      await db.query(
        "INSERT INTO meeting_attendance VALUES ($1, $2, $3) ON CONFLICT (meeting_id, user_id) DO UPDATE SET status = EXCLUDED.status",
        [id, user.id, oneOf(input, "status", "Yanıt", ["yes", "no", "proxy"])]
      );
    },
  },

  createMeeting: {
    role: "admin",
    async run({ db, input }) {
      const title = text(input, "title", "Toplantı başlığı", 5);
      await db.query("INSERT INTO meetings (id, title, date, location, agenda) VALUES ($1, $2, $3, $4, $5)", [
        uid("m"), title, date(input, "date", "Toplantı tarihi"), text(input, "location", "Yer"),
        JSON.stringify(textList(input, "agenda", "Gündem maddesi", 1)),
      ]);
      await notify(db, { title: "Toplantı daveti", body: title, type: "meeting", audience: "all" });
    },
  },

  addCalendarEvent: {
    role: "admin",
    async run({ db, input }) {
      const title = text(input, "title", "Etkinlik başlığı", 3);
      const start = date(input, "start", "Tarih");
      const id = uid("ce");
      await db.query(
        "INSERT INTO calendar_events (id, title, starts_at, ends_at, type, location, description) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        [id, title, start, input.end ? date(input, "end", "Bitiş") : null,
          oneOf(input, "type", "Etkinlik türü", ["maintenance", "cleaning", "inspection", "social", "other"]),
          optional(input, "location", "Yer"), optional(input, "description", "Açıklama", 2000)]
      );
      const day = start.toLocaleDateString("tr-TR", { day: "numeric", month: "long", timeZone: "Europe/Istanbul" });
      await notify(db, { title: "Takvime yeni etkinlik eklendi", body: `${title} · ${day}`, type: "system", audience: "all" });
      return { id };
    },
  },

  removeCalendarEvent: {
    role: "admin",
    async run({ db, input }) {
      await db.query("DELETE FROM calendar_events WHERE id = $1", [text(input, "eventId", "Etkinlik", 1)]);
    },
  },

  createApartment: {
    role: "admin",
    async run({ db, input }) {
      const { id, block, no } = apartmentKey(input);
      const { rowCount } = await db.query(
        `INSERT INTO apartments (id, block, no, owner_name, resident_count, rights_total) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT DO NOTHING`,
        [id, block, no, text(input, "ownerName", "Daire sahibi") || "Belirtilmedi",
          integer(input, "residentCount", "Kişi sayısı", 1, 50), integer(input, "totalRights", "Arıza hakkı", 1, 1000)]
      );
      if (!rowCount) throw new AppError(`${id} dairesi zaten kayıtlı.`);
    },
  },

  addResident: {
    role: "admin",
    async run({ db, input }) {
      const apartment = await requireApartment(db, text(input, "apartmentId", "Daire", 1));
      const address = email(input);
      await requireFreeEmail(db, emailKey(address));
      const temporary = temporaryPassword();
      const id = uid("u");
      await db.query(
        `INSERT INTO users (id, name, role, email, email_key, password_hash, phone, apartment_id, avatar_color)
         VALUES ($1, $2, 'resident', $3, $4, $5, $6, $7, $8)`,
        [id, text(input, "name", "Ad soyad", 3), address, emailKey(address), await hashPassword(temporary),
          text(input, "phone", "Telefon", 0, 40), apartment.id, pickColor()]
      );
      await db.query("UPDATE apartments SET resident_count = resident_count + 1 WHERE id = $1", [apartment.id]);
      return { id, password: temporary };
    },
  },
};
