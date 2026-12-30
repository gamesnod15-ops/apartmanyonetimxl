import { NextResponse, type NextRequest } from "next/server";
import { AppError } from "./db";
import { asInput, type Input } from "./validate";

const NO_STORE = { "Cache-Control": "private, no-store" };

export function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/** Reads a JSON body and rejects requests sent from other sites. */
export async function readBody(request: NextRequest): Promise<Input> {
  const origin = request.headers.get("origin");
  const sameOrigin = origin !== null && URL.canParse(origin) && new URL(origin).host === request.headers.get("host");
  if (!sameOrigin || !request.headers.get("content-type")?.startsWith("application/json")) {
    throw new AppError("İstek reddedildi.", 403);
  }
  try {
    return asInput(await request.json());
  } catch {
    throw new AppError("Geçersiz istek.");
  }
}

export async function handle(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AppError) return json({ ok: false, error: error.message }, error.status);
    console.error(error);
    return json({ ok: false, error: "Beklenmeyen bir hata oluştu. Lütfen tekrar deneyin." }, 500);
  }
}
