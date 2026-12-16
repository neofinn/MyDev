import { NextResponse } from "next/server";
import { asc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/lib/server/db";
import { route } from "@/lib/server/http";
import { memberLimits, requireOwner } from "@/lib/server/members";

/** Everyone with an account here, for the owner. */
export const GET = route(async (req: Request) => {
  await requireOwner(req);
  const rows = await db
    .select({
      id: schema.users.id,
      email: schema.users.email,
      isOwner: schema.users.isOwner,
      createdAt: schema.users.createdAt,
      projects: sql<number>`(select count(*)::int from "projects" p where p."user_id" = "users"."id")`,
    })
    .from(schema.users)
    .where(eq(schema.users.isOwner, false))
    .orderBy(asc(schema.users.createdAt));
  return NextResponse.json({ members: rows, limits: memberLimits() });
});
