import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { audit } from "@/lib/server/auth";
import { env } from "@/lib/server/env";
import { ApiError, body, route } from "@/lib/server/http";
import { startRun } from "@/lib/server/agent/runner";
import { reportMessage, technicianThread } from "@/lib/server/technician";

function tokenOk(req: Request) {
  const want = env.technicianToken;
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!want || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

/**
 * Called by deploy/hostinger/technician.sh (on the server, with RELAYDOCK_TECHNICIAN_TOKEN) when it finds problems
 * it can't fix itself. Hands them to the owner's technician chat for this deployment's server, which uses the
 * owner's model provider to diagnose and fix them (server commands follow the gateway's technician mode).
 */
export const POST = route(async (req: Request) => {
  if (!tokenOk(req)) throw new ApiError(401, "Unauthorized");
  const r = await body(
    req,
    z.object({
      domain: z.string().max(255).optional(),
      https: z.string().max(20).optional(),
      cert_days: z.number().nullable().optional(),
      disk_free_mb: z.number().optional(),
      last_backup: z.string().max(255).optional(),
      problems: z.array(z.string().max(500)).max(30),
      actions: z.array(z.string().max(500)).max(30).optional(),
    }),
  );
  if (!r.problems.length) return NextResponse.json({ ok: true, skipped: "no problems" });
  const [owner] = await db.select().from(schema.users).where(eq(schema.users.isOwner, true)).limit(1);
  const gwUrl = env.defaultGateway?.url;
  if (!owner || !gwUrl) return NextResponse.json({ ok: true, skipped: "no owner account or deployment gateway yet" });
  const [gw] = await db.select().from(schema.gateways).where(and(eq(schema.gateways.userId, owner.id), eq(schema.gateways.url, gwUrl))).limit(1);
  if (!gw) return NextResponse.json({ ok: true, skipped: "the owner removed this server's gateway" });
  if (gw.technicianMode === "off") return NextResponse.json({ ok: true, skipped: "technician is turned off" });
  const thread = await technicianThread(owner.id, gw.id);
  if (thread.status === "running" || thread.status === "awaiting_approval") return NextResponse.json({ ok: true, skipped: "technician is busy", threadId: thread.id }, { status: 202 });
  await startRun(owner.id, thread.id, reportMessage(r));
  await audit(owner.id, "technician.report", thread.id, { problems: r.problems });
  return NextResponse.json({ ok: true, threadId: thread.id });
});
