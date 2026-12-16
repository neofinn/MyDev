import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db, schema } from "@/lib/server/db";
import { currentUser } from "@/lib/server/auth";
import { env } from "@/lib/server/env";
import { route } from "@/lib/server/http";
import { inviteIsValid } from "@/lib/server/members";

export const GET = route(async (req: Request) => {
  const [{ count }] = (await db.select({ count: sql<number>`count(*)::int` }).from(schema.users)) as [{ count: number }];
  const user = await currentUser();
  const invite = new URL(req.url).searchParams.get("invite");
  const inviteValid = invite && invite.length <= 100 ? await inviteIsValid(invite) : null;
  return NextResponse.json({ user, needsSetup: count === 0, allowSignup: env.allowSignup, inviteValid });
});
