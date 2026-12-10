import { z } from "zod";
import { auth } from "@/auth";
import { db } from "@/lib/db";

const schema = z.object({ runId: z.string().uuid(), action: z.string().min(1).max(80), summary: z.string().min(1).max(500), payload: z.record(z.string(), z.unknown()).default({}) });
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Sign in required" }, { status: 401 });
  const result = await db.query("SELECT a.id,a.run_id,a.action,a.summary,a.payload,a.status,a.created_at FROM approvals a JOIN runs r ON r.id=a.run_id JOIN projects p ON p.id=r.project_id WHERE p.owner_id=$1 ORDER BY a.created_at DESC LIMIT 100", [session.user.id]);
  return Response.json({ approvals: result.rows });
}
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Sign in required" }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid approval request" }, { status: 400 });
  const { runId, action, summary, payload } = parsed.data;
  const owner = await db.query("SELECT 1 FROM runs r JOIN projects p ON p.id=r.project_id WHERE r.id=$1 AND p.owner_id=$2", [runId, session.user.id]);
  if (!owner.rowCount) return Response.json({ error: "Run not found" }, { status: 404 });
  const result = await db.query("INSERT INTO approvals(run_id,action,summary,payload) VALUES($1,$2,$3,$4) RETURNING id,run_id,action,summary,payload,status,created_at", [runId, action, summary, payload]);
  return Response.json({ approval: result.rows[0] }, { status: 201 });
}
