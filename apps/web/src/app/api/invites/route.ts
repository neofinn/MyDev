import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { env } from "@/lib/server/env";
import { body, route } from "@/lib/server/http";
import { createInvite, requireOwner } from "@/lib/server/members";

/** The owner's invite links: pending and used. */
export const GET = route(async (req: Request) => {
  await requireOwner(req);
  const rows = await db
    .select({ id: schema.invites.id, note: schema.invites.note, expiresAt: schema.invites.expiresAt, usedAt: schema.invites.usedAt, usedBy: schema.users.email, createdAt: schema.invites.createdAt })
    .from(schema.invites)
    .leftJoin(schema.users, eq(schema.users.id, schema.invites.usedBy))
    .orderBy(desc(schema.invites.createdAt))
    .limit(50);
  return NextResponse.json({ invites: rows });
});

/** A new single-use invite link. The code is shown once; only its hash is kept. */
export const POST = route(async (req: Request) => {
  const owner = await requireOwner(req);
  const b = await body(req, z.object({ note: z.string().max(120).optional(), days: z.number().int().min(1).max(30).default(7) }));
  const inv = await createInvite(owner.id, b.note, b.days);
  return NextResponse.json({ id: inv.id, url: `${env.appUrl}/login?invite=${inv.code}`, expiresAt: inv.expiresAt }, { status: 201 });
});
