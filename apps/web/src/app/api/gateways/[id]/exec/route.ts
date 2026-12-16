import { z } from "zod";
import { eq } from "drizzle-orm";
import { audit, requireUser } from "@/lib/server/auth";
import { body, jsonError, sseResponse, type Ctx } from "@/lib/server/http";
import { hostGateway } from "@/lib/server/host-commands";
import { db, schema } from "@/lib/server/db";

/** User-typed command from the server terminal: runs as root on the host. The user is the actor, so no approval card. */
export async function POST(req: Request, ctx: Ctx) {
  try {
    const user = await requireUser(req);
    const { id } = await ctx.params;
    const b = await body(
      req,
      z.object({
        command: z.string().min(1).max(20000),
        label: z.string().max(2000).optional(),
        cwd: z.string().max(1024).regex(/^\//).optional(),
        timeoutSec: z.number().int().min(1).max(3600).optional(),
      }),
    );
    const { gw } = await hostGateway(user.id, id);
    const label = b.label ?? b.command;
    await audit(user.id, "server.exec", id, { command: b.command.slice(0, 500) });
    return sseResponse(req, async (send, signal) => {
      const [run] = await db.insert(schema.commandRuns).values({ projectId: null, source: "user", command: `[server] ${label}` }).returning({ id: schema.commandRuns.id });
      send("run", { id: run!.id });
      let output = "";
      let exitCode: number | null = null;
      let timedOut = false;
      try {
        for await (const f of gw.hostExec({ command: b.command, cwd: b.cwd, timeoutSec: b.timeoutSec ?? 600 }, signal)) {
          if (f.type === "stdout" || f.type === "stderr") output += f.data;
          if (f.type === "exit") {
            exitCode = f.code;
            timedOut = f.timedOut;
          }
          send("frame", f);
        }
      } finally {
        await db.update(schema.commandRuns).set({ output: output.slice(-200_000), exitCode, timedOut, finishedAt: new Date() }).where(eq(schema.commandRuns.id, run!.id));
      }
    });
  } catch (e) {
    return jsonError(e);
  }
}
