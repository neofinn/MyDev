import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/server/db";
import { requireUser } from "@/lib/server/auth";
import { ApiError, route, type Ctx } from "@/lib/server/http";
import { startOAuth } from "@/lib/server/mcp-oauth";

/** Start sign-in for an OAuth connector: returns the provider's sign-in page (or null if already signed in). */
export const POST = route(async (req: Request, ctx: Ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const [row] = await db.select().from(schema.mcpConnectors).where(and(eq(schema.mcpConnectors.id, id), eq(schema.mcpConnectors.userId, user.id)));
  if (!row) throw new ApiError(404, "Connector not found");
  if (row.authType !== "oauth") throw new ApiError(400, "This connector uses a token, not sign-in");
  try {
    return NextResponse.json({ authorizeUrl: await startOAuth(user.id, row) });
  } catch (e) {
    throw new ApiError(502, `Couldn't start sign-in: ${(e as Error).message}`);
  }
});
