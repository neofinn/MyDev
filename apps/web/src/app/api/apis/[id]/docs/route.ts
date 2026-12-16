import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { requireUser } from "@/lib/server/auth";
import { ApiError, body, route, type Ctx } from "@/lib/server/http";
import { fetchDocs } from "@/lib/server/api-connections";
import { loadApi } from "../../shared";

/** Download the docs again (from the saved URL, or a new one). */
export const POST = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const row = await loadApi(user.id, id);
  const b = await body(req, z.object({ docsUrl: z.string().url().max(1000).optional() }));
  const url = b.docsUrl ?? row.docsUrl;
  if (!url) throw new ApiError(400, "No docs URL saved for this API; give one, or paste the docs instead");
  const docs = await fetchDocs(url);
  await db.update(schema.apiConnections).set({ docs, docsUrl: url, docsFetchedAt: new Date() }).where(eq(schema.apiConnections.id, id));
  return NextResponse.json({ ok: true, docsChars: docs.length });
});
