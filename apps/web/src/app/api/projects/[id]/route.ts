import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { audit, requireUser } from "@/lib/server/auth";
import { ApiError, body, route, type Ctx } from "@/lib/server/http";
import { loadProject, projectGateway, syncEnvState } from "@/lib/server/projects";

export const GET = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const project = await loadProject(user.id, id);
  let env = null;
  let gatewayError: string | null = null;
  if (project.gatewayId) {
    try {
      env = await (await projectGateway(user.id, project)).get(project.envId);
      if (env.state !== project.envState) await syncEnvState(project.id, env.state);
    } catch (e) {
      gatewayError = (e as Error).message;
    }
  }
  return NextResponse.json({ project: { ...project, envState: env?.state ?? project.envState }, environment: env, gatewayError });
});

export const PATCH = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const project = await loadProject(user.id, id);
  const b = await body(req, z.object({ autoApprove: z.boolean().optional(), name: z.string().min(1).max(80).optional() }));
  const [row] = await db
    .update(schema.projects)
    .set({ ...(b.autoApprove !== undefined && { autoApprove: b.autoApprove }), ...(b.name && { name: b.name }), updatedAt: new Date() })
    .where(eq(schema.projects.id, project.id))
    .returning();
  await audit(user.id, "project.update", id, b);
  return NextResponse.json({ project: row });
});

/** Deleting a project destroys its environment and workspace volume: the client must echo the project name. */
export const DELETE = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const project = await loadProject(user.id, id);
  const { confirm } = await body(req, z.object({ confirm: z.string() }));
  if (confirm !== project.name) throw new ApiError(400, "Type the project name to confirm deletion");
  if (project.gatewayId && project.envState !== "missing") {
    await (await projectGateway(user.id, project)).destroy(project.envId);
  }
  await db.delete(schema.projects).where(eq(schema.projects.id, id));
  await audit(user.id, "project.delete", id, { name: project.name });
  return NextResponse.json({ ok: true });
});
