import { NextResponse } from "next/server";
import { z } from "zod";
import { audit, requireUser } from "@/lib/server/auth";
import { ApiError, body, route, type Ctx } from "@/lib/server/http";
import { hostGateway, runOnHost } from "@/lib/server/host-commands";
import { installDir, parseStatus, startScript, statusScript } from "@/lib/app-update";
import { changesSince, currentVersion, latestRelease } from "@/lib/server/release";

/** What's installed on the server, what's new on GitHub, and how the last update went. */
export const GET = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const { gw } = await hostGateway(user.id, id);
  const { out } = await runOnHost(gw, statusScript(installDir()), 90, req.signal);
  const status = parseStatus(out);
  if (status.found && !status.source) {
    // Ready-built images: compare the version this app runs with the newest published one.
    const current = currentVersion();
    status.head = current.revision;
    status.headDate = current.built;
    try {
      const latest = await latestRelease(req.signal);
      status.remote = latest.revision;
      status.changes = current.revision && latest.revision === current.revision ? [] : changesSince(latest.changes, current.revision);
      status.behind = latest.revision && latest.revision !== current.revision ? Math.max(1, status.changes.length) : 0;
    } catch (e) {
      status.checkError = `Couldn't check for a new version: ${(e as Error).message}`;
    }
  }
  return NextResponse.json(status);
});

/** Start updating the server (git pull + rebuild), optionally turning on the studio and phone-app images. */
export const POST = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const b = await body(req, z.object({ studio: z.boolean().optional(), mobile: z.boolean().optional() }));
  const { gw } = await hostGateway(user.id, id);
  const { out } = await runOnHost(gw, startScript(installDir(), b), 60, req.signal);
  if (out.includes("NODIR")) throw new ApiError(409, `RelayDock isn't installed in ${installDir()} on this server (set RD_INSTALL_DIR).`);
  if (out.includes("ALREADY")) return NextResponse.json({ started: false, already: true });
  if (!out.includes("STARTED")) throw new ApiError(502, `Couldn't start the update: ${out.trim().slice(-500) || "no output"}`);
  await audit(user.id, "server.update", id, b);
  return NextResponse.json({ started: true });
});
