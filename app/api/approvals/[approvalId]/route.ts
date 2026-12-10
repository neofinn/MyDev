import { z } from "zod";
import { auth } from "@/auth";
import { db } from "@/lib/db";
const schema = z.object({ decision: z.enum(["approved", "rejected"]) });
export async function PATCH(request: Request, { params }: { params: Promise<{ approvalId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { approvalId } = await params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid decision" }, { status: 400 });
  const result = await db.query(`UPDATE approvals a SET status=$1,resolved_at=now() FROM runs r JOIN projects p ON p.id=r.project_id
    WHERE a.id=$2 AND a.run_id=r.id AND p.owner_id=$3 AND a.status='pending' RETURNING a.id,a.status,a.resolved_at`, [parsed.data.decision, approvalId, session.user.id]);
  if (!result.rowCount) return Response.json({ error: "Pending approval not found" }, { status: 404 });
  return Response.json({ approval: result.rows[0] });
}
