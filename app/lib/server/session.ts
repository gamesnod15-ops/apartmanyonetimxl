import { createHash, randomBytes } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import type { Pool, PoolClient } from "pg";
import type { User } from "../types";
import { AppError } from "./db";

const COOKIE = "ay_session";
const DAYS = 30;

type Db = Pool | PoolClient;

export const USER_COLUMNS = `u.id, u.name, u.role, u.email, u.phone, u.apartment_id AS "apartmentId", u.title, u.avatar_color AS "avatarColor"`;

const digest = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createSession(db: Db, userId: string) {
  const token = randomBytes(32).toString("base64url");
  await db.query("DELETE FROM sessions WHERE expires_at < now()");
  await db.query(
    `INSERT INTO sessions VALUES ($1, $2, now() + interval '${DAYS} days')`,
    [digest(token), userId]
  );
  return token;
}

export function setSessionCookie(response: NextResponse, token: string) {
  response.cookies.set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: token ? DAYS * 86400 : 0,
  });
}

export async function currentUser(db: Db, request: NextRequest): Promise<User | null> {
  const token = request.cookies.get(COOKIE)?.value;
  if (!token) return null;
  const result = await db.query(
    `SELECT ${USER_COLUMNS} FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [digest(token)]
  );
  return result.rows[0] ?? null;
}

export async function endSession(db: Db, request: NextRequest) {
  const token = request.cookies.get(COOKIE)?.value;
  if (token) await db.query("DELETE FROM sessions WHERE token_hash = $1", [digest(token)]);
}

/** Signs the user out everywhere except on the device making this request. */
export async function endOtherSessions(db: Db, request: NextRequest, userId: string) {
  const token = request.cookies.get(COOKIE)?.value ?? "";
  await db.query("DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2", [userId, digest(token)]);
}

export function clientIp(request: NextRequest) {
  return (
    request.headers.get("x-real-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    "local"
  );
}

/** Counts the attempt, then refuses it when there were too many in the window. */
export async function limit(db: Db, key: string, max: number, minutes: number) {
  await db.query("DELETE FROM rate_events WHERE at < now() - interval '1 day'");
  await db.query("INSERT INTO rate_events (key) VALUES ($1)", [key]);
  const { rows } = await db.query(
    "SELECT count(*)::int AS n FROM rate_events WHERE key = $1 AND at > now() - make_interval(mins => $2)",
    [key, minutes]
  );
  if (rows[0].n > max) {
    throw new AppError("Çok fazla deneme yapıldı. Lütfen bir süre sonra tekrar deneyin.", 429);
  }
}
