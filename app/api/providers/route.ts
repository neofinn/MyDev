import { z } from "zod";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { encryptSecret } from "@/lib/secrets";
import { assertPublicApiUrl } from "@/lib/safe-url";

const inputSchema = z.object({
  kind: z.enum(["anthropic", "openai-compatible"]),
  baseUrl: z.string().url().max(500).optional(),
  model: z.string().min(1).max(160),
  apiKey: z.string().min(1).max(4000),
  label: z.string().max(80).optional(),
});

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Sign in required" }, { status: 401 });
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid provider settings" }, { status: 400 });
  const data = parsed.data;
  if (data.kind === "openai-compatible" && !data.baseUrl) return Response.json({ error: "A compatible API URL is required" }, { status: 400 });
  if (data.baseUrl) try { await assertPublicApiUrl(data.baseUrl); } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Invalid API URL" }, { status: 400 }); }
  await db.query(`INSERT INTO providers(user_id, kind, base_url, model, api_key_ciphertext, label)
    VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (user_id, label) DO UPDATE SET kind=EXCLUDED.kind, base_url=EXCLUDED.base_url, model=EXCLUDED.model, api_key_ciphertext=EXCLUDED.api_key_ciphertext, updated_at=now()`,
    [session.user.id, data.kind, data.baseUrl ?? null, data.model, encryptSecret(data.apiKey), data.label ?? "default"]);
  return Response.json({ saved: true }, { status: 201 });
}

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Sign in required" }, { status: 401 });
  const { rows } = await db.query("SELECT id, kind, base_url, model, label, created_at, updated_at FROM providers WHERE user_id=$1 ORDER BY created_at", [session.user.id]);
  return Response.json({ providers: rows });
}
