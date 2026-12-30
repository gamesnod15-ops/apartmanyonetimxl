import type { NextRequest } from "next/server";
import { actions } from "@/app/lib/server/actions";
import { AppError, getPool, transaction } from "@/app/lib/server/db";
import { handle, json, readBody } from "@/app/lib/server/http";
import { currentUser } from "@/app/lib/server/session";
import { loadState } from "@/app/lib/server/state";
import { asInput } from "@/app/lib/server/validate";

export async function POST(request: NextRequest) {
  return handle(async () => {
    const body = await readBody(request);
    const db = await getPool();
    const user = await currentUser(db, request);
    if (!user) throw new AppError("Oturumunuz sona erdi. Lütfen tekrar giriş yapın.", 401);

    const name = String(body.name);
    const action = Object.hasOwn(actions, name) ? actions[name] : null;
    if (!action) throw new AppError("Geçersiz işlem.");
    if (action.role && action.role !== user.role) throw new AppError("Bu işlem için yetkiniz yok.", 403);

    const input = asInput(body.input ?? {});
    const extra = await transaction((client) => action.run({ db: client, user, input, request }));
    const fresh = (await currentUser(db, request)) ?? user;
    return json({ ok: true, ...extra, user: fresh, data: await loadState(db, fresh) });
  });
}
