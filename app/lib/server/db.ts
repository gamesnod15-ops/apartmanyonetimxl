import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { migrate } from "./schema";

/** An error whose message is safe to show to the person using the app. */
export class AppError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

let pool: Pool | undefined;
let ready: Promise<void> | undefined;

export async function getPool() {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!connectionString) {
      throw new AppError("Veritabanı henüz bağlanmadı. Lütfen yönetimle iletişime geçin.", 503);
    }
    const url = new URL(connectionString);
    if (url.hostname.includes(".supabase.") && url.searchParams.get("sslmode") === "require") {
      // Supabase signs its certificate with its own CA. Keep the connection encrypted, with
      // libpq's meaning of "require", instead of failing on the unknown CA.
      url.searchParams.set("uselibpqcompat", "true");
    }
    pool = new Pool({ connectionString: url.toString(), max: 5, idleTimeoutMillis: 10_000 });
    // An idle connection dropped by the server must not crash the process.
    pool.on("error", (error) => console.error("Idle database connection failed", error));
  }
  const current = pool;
  ready ??= (async () => {
    const client = await current.connect();
    try {
      await migrate(client);
    } finally {
      client.release();
    }
  })();
  try {
    await ready;
  } catch (error) {
    ready = undefined;
    throw error;
  }
  return current;
}

export async function transaction<T>(run: (client: PoolClient) => Promise<T>) {
  const client = await (await getPool()).connect();
  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function uid(prefix: string) {
  return `${prefix}-${randomUUID()}`;
}
