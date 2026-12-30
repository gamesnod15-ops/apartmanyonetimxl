import type { Client, PoolClient } from "pg";

const SCHEMA_VERSION = 1;

const SCHEMA_SQL = `
CREATE TABLE apartments (
  id text PRIMARY KEY,
  block text NOT NULL,
  no text NOT NULL,
  owner_name text NOT NULL,
  resident_count int NOT NULL DEFAULT 1,
  rights_total int NOT NULL DEFAULT 6,
  rights_used int NOT NULL DEFAULT 0
);
CREATE TABLE users (
  id text PRIMARY KEY,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('resident', 'admin')),
  email text NOT NULL,
  email_key text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  phone text NOT NULL DEFAULT '',
  apartment_id text REFERENCES apartments(id),
  title text,
  avatar_color text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE rate_events (key text NOT NULL, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX rate_events_key ON rate_events(key, at);
CREATE TABLE tickets (
  id text PRIMARY KEY,
  apartment_id text NOT NULL REFERENCES apartments(id),
  title text NOT NULL,
  description text NOT NULL,
  category text NOT NULL,
  location text,
  priority text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  photo text,
  assigned_to text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tickets_apartment ON tickets(apartment_id);
CREATE TABLE ticket_messages (
  id text PRIMARY KEY,
  ticket_id text NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  author_id text NOT NULL,
  author_name text NOT NULL,
  text text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ticket_messages_ticket ON ticket_messages(ticket_id);
CREATE SEQUENCE invoice_seq;
CREATE TABLE payments (
  id text PRIMARY KEY,
  apartment_id text NOT NULL REFERENCES apartments(id),
  period text NOT NULL,
  amount double precision NOT NULL CHECK (amount > 0),
  due_date timestamptz NOT NULL,
  reported_at timestamptz,
  paid_at timestamptz,
  method text,
  invoice_no text NOT NULL UNIQUE
);
CREATE INDEX payments_apartment ON payments(apartment_id);
CREATE TABLE announcements (
  id text PRIMARY KEY,
  title text NOT NULL,
  body text NOT NULL,
  category text NOT NULL,
  important boolean NOT NULL,
  blocks jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE polls (
  id text PRIMARY KEY,
  question text NOT NULL,
  description text NOT NULL,
  options jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz NOT NULL
);
CREATE TABLE poll_votes (
  poll_id text NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  option_id text NOT NULL,
  PRIMARY KEY (poll_id, user_id)
);
CREATE TABLE packages (
  id text PRIMARY KEY,
  apartment_id text NOT NULL REFERENCES apartments(id),
  courier text NOT NULL,
  code text NOT NULL,
  description text NOT NULL,
  received_by text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);
CREATE TABLE meetings (
  id text PRIMARY KEY,
  title text NOT NULL,
  date timestamptz NOT NULL,
  location text NOT NULL,
  agenda jsonb NOT NULL
);
CREATE TABLE meeting_attendance (
  meeting_id text NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  status text NOT NULL,
  PRIMARY KEY (meeting_id, user_id)
);
CREATE TABLE calendar_events (
  id text PRIMARY KEY,
  title text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  type text NOT NULL,
  location text,
  description text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE registrations (
  id text PRIMARY KEY,
  block text NOT NULL,
  no text NOT NULL,
  owner_name text NOT NULL,
  resident_count int NOT NULL,
  occupancy_type text NOT NULL,
  name text NOT NULL,
  email text NOT NULL,
  email_key text NOT NULL,
  phone text NOT NULL,
  vehicle_plate text,
  emergency_contact_name text,
  emergency_contact_phone text,
  note text,
  password_hash text,
  status text NOT NULL DEFAULT 'pending',
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  review_note text
);
CREATE UNIQUE INDEX registrations_pending ON registrations(email_key) WHERE status = 'pending';
CREATE TABLE notifications (
  id text PRIMARY KEY,
  title text NOT NULL,
  body text NOT NULL,
  type text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  audience text NOT NULL CHECK (audience IN ('all', 'admin', 'resident')),
  apartment_id text REFERENCES apartments(id),
  block_filter jsonb,
  CHECK (audience <> 'resident' OR apartment_id IS NOT NULL)
);
CREATE INDEX notifications_at ON notifications(at DESC);
CREATE TABLE notification_reads (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notification_id text NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, notification_id)
);
CREATE TABLE transfers (
  id text PRIMARY KEY,
  from_apartment_id text NOT NULL REFERENCES apartments(id),
  to_apartment_id text NOT NULL REFERENCES apartments(id),
  count int NOT NULL CHECK (count > 0),
  note text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE schema_version (version int NOT NULL);
-- Hosts such as Supabase expose the public schema over a web API. The app connects as the
-- table owner, which is not affected; everyone else gets no rows.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['apartments','users','sessions','rate_events','tickets','ticket_messages','payments',
    'announcements','polls','poll_votes','packages','meetings','meeting_attendance','calendar_events','registrations',
    'notifications','notification_reads','transfers','schema_version'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
INSERT INTO schema_version VALUES (${SCHEMA_VERSION});
`;

/** Creates the tables on first use. Safe to call from several instances at once. */
export async function migrate(client: Client | PoolClient) {
  const exists = async () =>
    (await client.query("SELECT to_regclass('schema_version') IS NOT NULL AS ok")).rows[0].ok;
  if (await exists()) return;
  await client.query("BEGIN");
  try {
    await client.query("SELECT pg_advisory_xact_lock(724519)");
    if (!(await exists())) await client.query(SCHEMA_SQL);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
