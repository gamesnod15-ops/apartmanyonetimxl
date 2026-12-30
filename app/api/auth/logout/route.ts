import type { NextRequest } from "next/server";
import { getPool } from "@/app/lib/server/db";
import { handle, json, readBody } from "@/app/lib/server/http";
import { endSession, setSessionCookie } from "@/app/lib/server/session";

export async function POST(request: NextRequest) {
  return handle(async () => {
    await readBody(request);
    await endSession(await getPool(), request);
    const response = json({ ok: true });
    setSessionCookie(response, "");
    return response;
  });
}
