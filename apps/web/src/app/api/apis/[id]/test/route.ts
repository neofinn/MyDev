import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { body, route, type Ctx } from "@/lib/server/http";
import { callApi } from "@/lib/server/api-connections";
import { loadApi } from "../../shared";

/** Send one GET (default: the base URL) with the saved key, to check the URL and key work. */
export const POST = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const row = await loadApi(user.id, id);
  const b = await body(req, z.object({ path: z.string().max(500).optional() }));
  try {
    const r = await callApi(user.id, row, { method: "GET", path: b.path || "/" });
    return NextResponse.json({ ok: r.ok, status: r.status, preview: r.body.slice(0, 300) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message });
  }
});
