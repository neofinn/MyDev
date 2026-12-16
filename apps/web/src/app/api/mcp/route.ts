import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { audit, requireUser } from "@/lib/server/auth";
import { ApiError, body, route } from "@/lib/server/http";
import { ConnectorOAuth, startOAuth } from "@/lib/server/mcp-oauth";
import { putSecret, secretHint } from "@/lib/server/secrets";
import { assertSafeOutboundUrl } from "@/lib/server/url-guard";

export const GET = route(async (req: Request) => {
  const user = await requireUser(req);
  const rows = await db.select().from(schema.mcpConnectors).where(eq(schema.mcpConnectors.userId, user.id)).orderBy(asc(schema.mcpConnectors.name));
  return NextResponse.json({
    connectors: await Promise.all(
      rows.map(async (row) => {
        const { secretId, userId: _u, oauthState: _s, ...c } = row;
        return row.authType === "oauth"
          ? { ...c, tokenHint: null, signedIn: (await ConnectorOAuth.load(user.id, row)).signedIn }
          : { ...c, tokenHint: await secretHint(user.id, secretId), signedIn: true };
      }),
    ),
  });
});

export const POST = route(async (req: Request) => {
  const user = await requireUser(req);
  const b = await body(
    req,
    z.object({
      name: z.string().min(1).max(40).regex(/^[\w .-]+$/, "Letters, numbers, spaces, . _ - only"),
      url: z.string().url().max(500),
      token: z.string().max(4096).optional(),
      authType: z.enum(["token", "oauth"]).default("token"),
      autoApproveReads: z.boolean().optional(),
    }),
  );
  await assertSafeOutboundUrl(b.url);
  const existing = await db.select({ name: schema.mcpConnectors.name }).from(schema.mcpConnectors).where(eq(schema.mcpConnectors.userId, user.id));
  if (existing.some((e) => e.name.toLowerCase() === b.name.toLowerCase())) throw new ApiError(409, `A connector named ${b.name} already exists`);
  const secretId = b.authType === "token" && b.token ? await putSecret(user.id, "mcp_token", b.token) : null;
  const [row] = await db
    .insert(schema.mcpConnectors)
    .values({ userId: user.id, name: b.name, url: b.url, secretId, authType: b.authType, autoApproveReads: b.autoApproveReads ?? true })
    .returning();
  await audit(user.id, "mcp.create", row!.id, { url: b.url, authType: b.authType });
  let authorizeUrl: string | null = null;
  if (b.authType === "oauth") {
    try {
      authorizeUrl = await startOAuth(user.id, row!);
    } catch (e) {
      throw new ApiError(502, `Added, but couldn't start sign-in: ${(e as Error).message}`);
    }
  }
  return NextResponse.json({ id: row!.id, authorizeUrl }, { status: 201 });
});
