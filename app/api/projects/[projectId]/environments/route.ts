import { z } from "zod";
import { auth } from "@/auth";
import { db } from "@/lib/db";

const schema = z.object({ name: z.string().min(1).max(64) });
export async function GET(_request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { projectId } = await params;
  const result = await db.query("SELECT e.id,e.name,e.status,e.created_at FROM environments e JOIN projects p ON p.id=e.project_id WHERE p.id=$1 AND p.owner_id=$2 ORDER BY e.created_at DESC", [projectId, session.user.id]);
  return Response.json({ environments: result.rows });
}
export async function POST(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { projectId } = await params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid environment" }, { status: 400 });
  const project = await db.query("SELECT id FROM projects WHERE id=$1 AND owner_id=$2", [projectId, session.user.id]);
  if (!project.rowCount) return Response.json({ error: "Project not found" }, { status: 404 });
  const local = await db.query("INSERT INTO environments(project_id,name,status) VALUES($1,$2,'provisioning') RETURNING id,name,status", [projectId, parsed.data.name]);
  const env = local.rows[0] as { id: string; name: string; status: string };
  try {
    const gatewayUrl = process.env.ENVIRONMENT_GATEWAY_URL;
    const gatewayToken = process.env.ENVIRONMENT_GATEWAY_TOKEN;
    if (!gatewayUrl || !gatewayToken) throw new Error("Environment gateway is not configured");
    const response = await fetch(`${gatewayUrl.replace(/\/$/, "")}/v1/environments`, { method: "POST", headers: { authorization: `Bearer ${gatewayToken}`, "content-type": "application/json" }, body: JSON.stringify({ id: env.id }) });
    if (!response.ok) throw new Error("Environment gateway could not provision the container");
    const remote = await response.json() as { id: string };
    await db.query("UPDATE environments SET gateway_id=$1,status='running' WHERE id=$2", [remote.id, env.id]);
    return Response.json({ environment: { ...env, status: "running" } }, { status: 201 });
  } catch (error) {
    await db.query("UPDATE environments SET status='error' WHERE id=$1", [env.id]);
    return Response.json({ error: error instanceof Error ? error.message : "Environment provisioning failed", environmentId: env.id }, { status: 502 });
  }
}
