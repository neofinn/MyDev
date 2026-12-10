import { z } from "zod";
import { auth } from "@/auth";
import { db } from "@/lib/db";

const schema = z.object({ name: z.string().min(1).max(100), repositoryUrl: z.string().url().max(500).optional(), defaultBranch: z.string().min(1).max(128).default("main") });
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Sign in required" }, { status: 401 });
  const result = await db.query("SELECT id,name,repo_url,default_branch,created_at FROM projects WHERE owner_id=$1 ORDER BY created_at DESC", [session.user.id]);
  return Response.json({ projects: result.rows });
}
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Sign in required" }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid project" }, { status: 400 });
  const { name, repositoryUrl, defaultBranch } = parsed.data;
  const result = await db.query("INSERT INTO projects(owner_id,name,repo_url,default_branch) VALUES($1,$2,$3,$4) RETURNING id,name,repo_url,default_branch,created_at", [session.user.id, name, repositoryUrl ?? null, defaultBranch]);
  return Response.json({ project: result.rows[0] }, { status: 201 });
}
