import type { Pool } from "pg";
import type { AppData, User } from "../types";
import { USER_COLUMNS } from "./session";

/** "Ahmet Yılmaz" -> "Ahmet Y.", so neighbours do not see each other's full names. */
function shortName(name: string) {
  const parts = name.split(/\s+/).filter(Boolean);
  return parts.length < 2 ? name : `${parts.slice(0, -1).join(" ")} ${parts[parts.length - 1][0]}.`;
}

function clean<T>(rows: Record<string, unknown>[]): T[] {
  return rows.map(
    (row) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)) as T
  );
}

/** Everything this user may see. Residents only get their own apartment's records. */
export async function loadState(db: Pool, user: User): Promise<AppData> {
  const admin = user.role === "admin";
  const mine = user.apartmentId ?? null;
  const own = (column: string) => `($1::boolean OR ${column} = $2)`;
  const scope = [admin, mine];
  const query = async <T>(sql: string, values: unknown[] = []) =>
    clean<T>((await db.query(sql, values)).rows);

  const [
    apartments, users, tickets, payments, announcements, polls,
    packages, meetings, calendarEvents, registrations, notifications, transfers,
  ] = await Promise.all([
    query<AppData["apartments"][number]>(
      `SELECT a.id, a.block, a.no, a.owner_name AS "ownerName", a.resident_count AS "residentCount",
        -COALESCE((SELECT sum(p.amount) FROM payments p WHERE p.apartment_id = a.id AND p.paid_at IS NULL), 0) AS balance,
        json_build_object('total', a.rights_total, 'used', a.rights_used) AS rights
       FROM apartments a`
    ),
    query<User>(`SELECT ${USER_COLUMNS} FROM users u WHERE $1::boolean OR u.id = $2 ORDER BY u.created_at, u.id`, [admin, user.id]),
    query<AppData["tickets"][number]>(
      `SELECT t.id, t.apartment_id AS "apartmentId", t.title, t.description, t.category, t.location, t.priority, t.status,
        CASE WHEN t.photo IS NOT NULL THEN '/api/tickets/' || t.id || '/photo' END AS photo,
        t.assigned_to AS "assignedTo", t.created_at AS "createdAt", t.updated_at AS "updatedAt",
        COALESCE((SELECT json_agg(json_build_object('id', m.id, 'authorId', m.author_id, 'authorName', m.author_name, 'text', m.text, 'at', m.at) ORDER BY m.at)
          FROM ticket_messages m WHERE m.ticket_id = t.id), '[]') AS messages
       FROM tickets t WHERE ${own("t.apartment_id")} ORDER BY t.created_at DESC`, scope
    ),
    query<AppData["payments"][number]>(
      `SELECT id, apartment_id AS "apartmentId", period, amount, due_date AS "dueDate", reported_at AS "reportedAt",
        paid_at AS "paidAt", method, invoice_no AS "invoiceNo",
        CASE WHEN paid_at IS NOT NULL THEN 'paid' WHEN due_date < now() THEN 'overdue' ELSE 'pending' END AS status
       FROM payments WHERE ${own("apartment_id")} ORDER BY due_date DESC`, scope
    ),
    query<AppData["announcements"][number]>(
      `SELECT id, title, body, category, important, blocks, created_at AS "createdAt" FROM announcements
       WHERE $1::boolean OR blocks ? (SELECT block FROM apartments WHERE id = $2) ORDER BY created_at DESC`, scope
    ),
    query<AppData["polls"][number]>(
      `SELECT p.id, p.question, p.description, p.created_at AS "createdAt", p.ends_at AS "endsAt",
        (SELECT json_agg(json_build_object('id', o->>'id', 'label', o->>'label',
          'votes', (SELECT count(*) FROM poll_votes v WHERE v.poll_id = p.id AND v.option_id = o->>'id')) ORDER BY n)
          FROM jsonb_array_elements(p.options) WITH ORDINALITY AS e(o, n)) AS options,
        COALESCE((SELECT json_object_agg(CASE WHEN v.user_id = $1 THEN v.user_id ELSE 'oy-' || v.n END,
            CASE WHEN v.user_id = $1 THEN v.option_id ELSE '' END)
          FROM (SELECT *, row_number() OVER () AS n FROM poll_votes WHERE poll_id = p.id) v), '{}') AS voters
       FROM polls p ORDER BY p.created_at DESC`, [user.id]
    ),
    query<AppData["packages"][number]>(
      `SELECT id, apartment_id AS "apartmentId", courier, code, description, received_by AS "receivedBy",
        received_at AS "receivedAt", delivered_at AS "deliveredAt",
        CASE WHEN delivered_at IS NULL THEN 'security' ELSE 'delivered' END AS status
       FROM packages WHERE ${own("apartment_id")} ORDER BY received_at DESC`, scope
    ),
    query<AppData["meetings"][number]>(
      `SELECT m.id, m.title, m.date, m.location, m.agenda,
        COALESCE((SELECT json_object_agg(CASE WHEN $1::boolean OR a.user_id = $2 THEN a.user_id ELSE 'k-' || a.n END, a.status)
          FROM (SELECT *, row_number() OVER () AS n FROM meeting_attendance WHERE meeting_id = m.id) a), '{}') AS attendance
       FROM meetings m ORDER BY m.date`, [admin, user.id]
    ),
    query<AppData["calendarEvents"][number]>(
      `SELECT id, title, starts_at AS start, ends_at AS "end", type, location, description, created_at AS "createdAt"
       FROM calendar_events ORDER BY starts_at`
    ),
    admin
      ? query<AppData["registrations"][number]>(
          `SELECT id, block, no, owner_name AS "ownerName", resident_count AS "residentCount", occupancy_type AS "occupancyType",
            name, email, phone, vehicle_plate AS "vehiclePlate", emergency_contact_name AS "emergencyContactName",
            emergency_contact_phone AS "emergencyContactPhone", note, status, submitted_at AS "submittedAt",
            reviewed_at AS "reviewedAt", review_note AS "reviewNote"
           FROM registrations ORDER BY submitted_at DESC`
        )
      : Promise.resolve([]),
    query<AppData["notifications"][number]>(
      `SELECT n.id, n.title, n.body, n.type, n.at, n.audience, r.user_id IS NOT NULL AS read
       FROM notifications n LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = $3
       WHERE ${VISIBLE_NOTIFICATION} ORDER BY n.at DESC LIMIT 100`, [...scope, user.id]
    ),
    query<AppData["transfers"][number]>(
      `SELECT id, from_apartment_id AS "fromApartmentId", to_apartment_id AS "toApartmentId", count, note, created_at AS "createdAt"
       FROM transfers WHERE $1::boolean OR from_apartment_id = $2 OR to_apartment_id = $2 ORDER BY created_at DESC`, scope
    ),
  ]);

  const collator = new Intl.Collator("tr", { numeric: true });
  apartments.sort((a, b) => collator.compare(a.id, b.id));

  return {
    apartments: admin
      ? apartments
      : apartments.map((item) =>
          item.id === mine
            ? item
            : { ...item, ownerName: shortName(item.ownerName), residentCount: 0, balance: 0 }
        ),
    users, tickets, payments, announcements, polls, packages, meetings,
    calendarEvents, registrations, notifications, transfers,
  };
}

/** $1 = is admin, $2 = own apartment. */
export const VISIBLE_NOTIFICATION = `(
  (n.audience = 'all' AND ($1::boolean OR n.block_filter IS NULL OR n.block_filter ? (SELECT block FROM apartments WHERE id = $2)))
  OR (n.audience = 'admin' AND $1::boolean)
  OR (n.audience = 'resident' AND NOT $1::boolean AND n.apartment_id = $2)
)`;
