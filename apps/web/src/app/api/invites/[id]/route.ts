import { NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/lib/server/db";
import { audit } from "@/lib/server/auth";
import { route, type Ctx } from "@/lib/server/http";
import { requireOwner } from "@/lib/server/members";

/** Revoke an unused invite link. */
export const DELETE = route(async (req: Request, ctx: Ctx) => {
  const owner = await requireOwner(req);
  const { id } = await ctx.params;
  await db.delete(schema.invites).where(and(eq(schema.invites.id, id), isNull(schema.invites.usedAt)));
  await audit(owner.id, "invite.revoke", id);
  return NextResponse.json({ ok: true });
});
