import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { audit, requireUser } from "@/lib/server/auth";
import { body, route, type Ctx } from "@/lib/server/http";
import { deleteSecret, putSecret } from "@/lib/server/secrets";
import { assertSafeOutboundUrl } from "@/lib/server/url-guard";
import { AUTH, loadApi } from "../shared";

export const PATCH = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const row = await loadApi(user.id, id);
  const b = await body(
    req,
    AUTH.partial().extend({
      baseUrl: z.string().url().max(500).optional(),
      key: z.string().max(8192).optional(),
      description: z.string().max(500).optional(),
      docs: z.string().max(2_000_000).optional(),
      enabled: z.boolean().optional(),
      autoApproveReads: z.boolean().optional(),
    }),
  );
  if (b.baseUrl) await assertSafeOutboundUrl(b.baseUrl);
  const secretId = b.key ? await putSecret(user.id, "api_key", b.key) : row.secretId;
  await db
    .update(schema.apiConnections)
    .set({
      ...(b.baseUrl && { baseUrl: b.baseUrl.replace(/\/+$/, "") }),
      ...(b.authType && { authType: b.authType }),
      ...(b.authName !== undefined && { authName: b.authName || null }),
      ...(b.authPrefix !== undefined && { authPrefix: b.authPrefix || null }),
      ...(b.description !== undefined && { description: b.description }),
      ...(b.docs !== undefined && { docs: b.docs, docsFetchedAt: new Date() }),
      ...(b.enabled !== undefined && { enabled: b.enabled }),
      ...(b.autoApproveReads !== undefined && { autoApproveReads: b.autoApproveReads }),
      secretId,
    })
    .where(eq(schema.apiConnections.id, id));
  if (b.key && row.secretId) await deleteSecret(user.id, row.secretId);
  await audit(user.id, "api.update", id);
  return NextResponse.json({ ok: true });
});

export const DELETE = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const row = await loadApi(user.id, id);
  await db.delete(schema.apiConnections).where(eq(schema.apiConnections.id, id));
  await deleteSecret(user.id, row.secretId);
  await audit(user.id, "api.delete", id);
  return NextResponse.json({ ok: true });
});
