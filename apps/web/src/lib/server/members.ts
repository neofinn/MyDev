import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { audit, requireUser, type SessionUser } from "./auth";
import { env } from "./env";
import { ApiError } from "./http";
import { putSecret } from "./secrets";
import { GatewayClient } from "./gateway-client";

const hash = (code: string) => createHash("sha256").update(code).digest("hex");

/** For owner-only API routes (invites, people). */
export async function requireOwner(req: Request): Promise<SessionUser> {
  const user = await requireUser(req);
  if (!user.isOwner) throw new ApiError(403, "Only the owner can do this");
  return user;
}

const num = (v: string | undefined, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
};

/** What an invited member may use on the owner's server. */
export function memberLimits() {
  return {
    projects: num(process.env.RELAYDOCK_MEMBER_PROJECTS, 3),
    cpus: num(process.env.RELAYDOCK_MEMBER_CPUS, 2),
    memoryMb: num(process.env.RELAYDOCK_MEMBER_MEMORY_MB, 4096),
  };
}

export async function createInvite(ownerId: string, note: string | undefined, days: number) {
  const code = randomBytes(18).toString("base64url");
  const [row] = await db
    .insert(schema.invites)
    .values({ codeHash: hash(code), createdBy: ownerId, note: note || null, expiresAt: new Date(Date.now() + days * 86_400_000) })
    .returning({ id: schema.invites.id, expiresAt: schema.invites.expiresAt });
  await audit(ownerId, "invite.create", row!.id, { note });
  return { id: row!.id, code, expiresAt: row!.expiresAt };
}

export async function inviteIsValid(code: string) {
  const [row] = await db
    .select({ id: schema.invites.id })
    .from(schema.invites)
    .where(and(eq(schema.invites.codeHash, hash(code)), isNull(schema.invites.usedAt), gt(schema.invites.expiresAt, new Date())));
  return !!row;
}

/** Marks the invite used (atomically, so a link works once). Returns its id, or null when it isn't valid. */
export async function consumeInvite(code: string): Promise<string | null> {
  const [row] = await db
    .update(schema.invites)
    .set({ usedAt: new Date() })
    .where(and(eq(schema.invites.codeHash, hash(code)), isNull(schema.invites.usedAt), gt(schema.invites.expiresAt, new Date())))
    .returning({ id: schema.invites.id });
  return row?.id ?? null;
}

export async function releaseInvite(id: string) {
  await db.update(schema.invites).set({ usedAt: null, usedBy: null }).where(eq(schema.invites.id, id));
}

export async function markInviteUsed(id: string, userId: string) {
  await db.update(schema.invites).set({ usedBy: userId }).where(eq(schema.invites.id, id));
}

/** The deployment's own server, for a member: projects only (shared=true). */
export async function addSharedServer(userId: string) {
  const gw = env.defaultGateway;
  if (!gw) return;
  const secretId = await putSecret(userId, "gateway_secret", gw.secret);
  const [row] = await db.insert(schema.gateways).values({ userId, label: "mydev server", url: gw.url, secretId, shared: true, technicianMode: "off" }).returning({ id: schema.gateways.id });
  await audit(userId, "gateway.create", row!.id, { url: gw.url, source: "invite" });
}

/**
 * On the shared server: refuses projects over a member's limits, and fills in CPU and memory within them (the gateway's
 * own defaults could be higher). Elsewhere the request is returned as is.
 */
export async function checkMemberProject(userId: string, gatewayId: string, req: { cpus?: number; memoryMb?: number }): Promise<{ cpus?: number; memoryMb?: number }> {
  const [gw] = await db.select({ shared: schema.gateways.shared }).from(schema.gateways).where(eq(schema.gateways.id, gatewayId));
  if (!gw?.shared) return req;
  const lim = memberLimits();
  const [{ count }] = (await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.projects)
    .where(and(eq(schema.projects.userId, userId), eq(schema.projects.gatewayId, gatewayId)))) as [{ count: number }];
  if (count >= lim.projects) throw new ApiError(403, `You can have up to ${lim.projects} projects on the shared server. Delete one first.`);
  if ((req.cpus ?? 1) > lim.cpus) throw new ApiError(403, `Projects on the shared server can use up to ${lim.cpus} CPUs.`);
  if ((req.memoryMb ?? 2048) > lim.memoryMb) throw new ApiError(403, `Projects on the shared server can use up to ${lim.memoryMb} MB of memory.`);
  return { cpus: req.cpus ?? Math.min(2, lim.cpus), memoryMb: req.memoryMb ?? Math.min(2048, lim.memoryMb) };
}

/** Remove a member: their environments on any of their gateways are destroyed, then the account and all its data. */
export async function removeMember(ownerId: string, memberId: string) {
  const [member] = await db.select().from(schema.users).where(eq(schema.users.id, memberId));
  if (!member) throw new ApiError(404, "No such person");
  if (member.isOwner) throw new ApiError(400, "The owner can't be removed");
  const projects = await db.select().from(schema.projects).where(eq(schema.projects.userId, memberId));
  const failed: string[] = [];
  for (const p of projects) {
    if (!p.gatewayId) continue;
    try {
      await (await GatewayClient.forGateway(memberId, p.gatewayId)).destroy(p.envId);
    } catch {
      failed.push(p.name);
    }
  }
  await db.delete(schema.users).where(eq(schema.users.id, memberId));
  await audit(ownerId, "member.remove", memberId, { email: member.email, failedEnvironments: failed });
  return { failed };
}
