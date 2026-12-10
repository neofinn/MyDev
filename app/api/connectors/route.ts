import { z } from "zod";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { encryptSecret } from "@/lib/secrets";

const schema = z.object({ kind: z.enum(["mcp-http", "mcp-sse"]), label: z.string().min(1).max(80), url: z.string().url().max(500), accessToken: z.string().max(4000).optional() });
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Sign in required" }, { status: 401 });
  const result = await db.query("SELECT id, kind, label, config, created_at FROM connectors WHERE user_id=$1 ORDER BY created_at", [session.user.id]);
  return Response.json({ connectors: result.rows });
}
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Sign in required" }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid connector settings" }, { status: 400 });
  const { kind, label, url, accessToken } = parsed.data;
  const result = await db.query("INSERT INTO connectors(user_id,kind,label,config,secret_ciphertext) VALUES ($1,$2,$3,$4,$5) RETURNING id,kind,label,config,created_at", [session.user.id, kind, label, { url }, accessToken ? encryptSecret(accessToken) : null]);
  return Response.json({ connector: result.rows[0] }, { status: 201 });
}
