import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { audit, createSession } from "@/lib/server/auth";
import { env } from "@/lib/server/env";
import { ApiError, assertSameOrigin, body, route } from "@/lib/server/http";
import { hashPassword } from "@/lib/server/password";
import { putSecret } from "@/lib/server/secrets";
import { addSharedServer, consumeInvite, markInviteUsed, releaseInvite } from "@/lib/server/members";

const Body = z.object({ email: z.string().email().max(320), password: z.string().min(10).max(200), invite: z.string().min(10).max(100).optional() });

/** Create the first (owner) account, or register with an invite (or when RELAYDOCK_ALLOW_SIGNUP=true). */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const { email, password, invite } = await body(req, Body);
  const [{ count }] = (await db.select({ count: sql<number>`count(*)::int` }).from(schema.users)) as [{ count: number }];
  // The first account is the owner. After that: an invite link from the owner, or open sign-up if turned on.
  const inviteId = count > 0 && invite ? await consumeInvite(invite) : null;
  if (count > 0 && invite && !inviteId) throw new ApiError(403, "This invite link is used up or has expired. Ask for a new one.");
  if (count > 0 && !inviteId && !env.allowSignup) throw new ApiError(403, "Sign-up is by invite only");
  const [user] = await db
    .insert(schema.users)
    .values({ email: email.toLowerCase(), passwordHash: await hashPassword(password), isOwner: count === 0 })
    .onConflictDoNothing()
    .returning();
  if (!user) {
    if (inviteId) await releaseInvite(inviteId);
    throw new ApiError(409, "An account with this email exists");
  }
  await createSession(user.id, req.headers.get("user-agent"));
  await audit(user.id, "auth.signup", undefined, inviteId ? { invite: inviteId } : undefined);
  // Invited people get projects on this server (with limits, never server access).
  if (inviteId) {
    await markInviteUsed(inviteId, user.id);
    await addSharedServer(user.id);
  }
  // The deployment's own gateway (same VPS) is ready to use for the owner without pasting its secret.
  const gw = env.defaultGateway;
  if (user.isOwner && gw) {
    const secretId = await putSecret(user.id, "gateway_secret", gw.secret);
    const [row] = await db.insert(schema.gateways).values({ userId: user.id, label: "This VPS", url: gw.url, secretId }).returning({ id: schema.gateways.id });
    await audit(user.id, "gateway.create", row!.id, { url: gw.url, source: "deployment" });
  }
  return NextResponse.json({ ok: true });
});
