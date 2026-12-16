import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { body, route } from "@/lib/server/http";
import { startRun } from "@/lib/server/agent/runner";
import { technicianThread } from "@/lib/server/technician";

/** Open the technician chat for a server (the latest one, or a fresh one); optionally start it with a message. */
export const POST = route(async (req: Request) => {
  const user = await requireUser(req);
  const b = await body(req, z.object({ gatewayId: z.string().uuid(), message: z.string().min(1).max(20000).optional(), fresh: z.boolean().optional() }));
  const thread = await technicianThread(user.id, b.gatewayId, { fresh: b.fresh });
  if (b.message) await startRun(user.id, thread.id, b.message);
  return NextResponse.json({ id: thread.id });
});
