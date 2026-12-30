// Fills an empty local database with sample records: npm run db:seed
// The sample accounts use a well-known password, so this refuses to touch a remote database.
import pg from "pg";
import { createSeedData } from "../app/lib/mock.ts";
import { hashPassword } from "../app/lib/server/password.ts";
import { migrate } from "../app/lib/server/schema.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set.");
if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)) {
  throw new Error("Demo data can only be added to a local database.");
}

const db = new pg.Client({ connectionString: url });
await db.connect();
await migrate(db);
if ((await db.query("SELECT 1 FROM users LIMIT 1")).rowCount) throw new Error("The database is not empty.");

const data = createSeedData();
const password = await hashPassword("1234");
const insert = (table: string, row: Record<string, unknown>) => {
  const keys = Object.keys(row);
  const values = Object.values(row).map((value) =>
    value !== null && typeof value === "object" ? JSON.stringify(value) : value
  );
  return db.query(
    `INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map((_, index) => `$${index + 1}`).join(", ")})`,
    values
  );
};

await db.query("BEGIN");
for (const a of data.apartments) {
  await insert("apartments", { id: a.id, block: a.block, no: a.no, owner_name: a.ownerName, resident_count: a.residentCount, rights_total: a.rights.total, rights_used: a.rights.used });
}
for (const u of data.users) {
  await insert("users", { id: u.id, name: u.name, role: u.role, email: u.email, email_key: u.email, password_hash: password, phone: u.phone, apartment_id: u.apartmentId, title: u.title, avatar_color: u.avatarColor });
}
for (const t of data.tickets) {
  await insert("tickets", { id: t.id, apartment_id: t.apartmentId, title: t.title, description: t.description, category: t.category, location: t.location, priority: t.priority, status: t.status, assigned_to: t.assignedTo, created_at: t.createdAt, updated_at: t.updatedAt });
  for (const m of t.messages) {
    await insert("ticket_messages", { id: m.id, ticket_id: t.id, author_id: m.authorId, author_name: m.authorName, text: m.text, at: m.at });
  }
}
for (const p of data.payments) {
  await insert("payments", { id: p.id, apartment_id: p.apartmentId, period: p.period, amount: p.amount, due_date: p.dueDate, paid_at: p.paidAt, method: p.method, invoice_no: `DEMO-${p.id}` });
}
for (const a of data.announcements) {
  await insert("announcements", { id: a.id, title: a.title, body: a.body, category: a.category, important: a.important, blocks: a.blocks, created_at: a.createdAt });
}
for (const p of data.polls) {
  await insert("polls", { id: p.id, question: p.question, description: p.description, options: p.options.map(({ id, label }) => ({ id, label })), created_at: p.createdAt, ends_at: p.endsAt });
  for (const option of p.options) {
    for (let index = 0; index < option.votes; index++) {
      await insert("poll_votes", { poll_id: p.id, user_id: `demo-${option.id}-${index}`, option_id: option.id });
    }
  }
}
for (const p of data.packages) {
  await insert("packages", { id: p.id, apartment_id: p.apartmentId, courier: p.courier, code: p.code, description: p.description, received_by: p.receivedBy, received_at: p.receivedAt, delivered_at: p.deliveredAt });
}
for (const m of data.meetings) {
  await insert("meetings", { id: m.id, title: m.title, date: m.date, location: m.location, agenda: m.agenda });
  for (const [userId, status] of Object.entries(m.attendance)) {
    await insert("meeting_attendance", { meeting_id: m.id, user_id: userId, status });
  }
}
for (const e of data.calendarEvents) {
  await insert("calendar_events", { id: e.id, title: e.title, starts_at: e.start, ends_at: e.end, type: e.type, location: e.location, description: e.description, created_at: e.createdAt });
}
for (const r of data.registrations) {
  await insert("registrations", { id: r.id, block: r.block, no: r.no, owner_name: r.ownerName, resident_count: r.residentCount, occupancy_type: r.occupancyType, name: r.name, email: r.email, email_key: r.email, phone: r.phone, vehicle_plate: r.vehiclePlate, emergency_contact_name: r.emergencyContactName, emergency_contact_phone: r.emergencyContactPhone, note: r.note, password_hash: password, status: r.status, submitted_at: r.submittedAt, reviewed_at: r.reviewedAt, review_note: r.reviewNote });
}
for (const n of data.notifications) {
  const apartmentId = data.users.find((user) => user.id === n.userId)?.apartmentId;
  if (n.audience === "resident" && !apartmentId) continue;
  await insert("notifications", { id: n.id, title: n.title, body: n.body, type: n.type, at: n.at, audience: n.audience, apartment_id: apartmentId });
}
for (const t of data.transfers) {
  await insert("transfers", { id: t.id, from_apartment_id: t.fromApartmentId, to_apartment_id: t.toApartmentId, count: t.count, note: t.note, created_at: t.createdAt });
}
await db.query("COMMIT");
await db.end();
console.log("Demo data added.");
