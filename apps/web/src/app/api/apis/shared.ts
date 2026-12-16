import "server-only";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/server/db";
import { ApiError } from "@/lib/server/http";
import { z } from "zod";

export const NAME = z.string().min(1).max(40).regex(/^[\w.-]+$/, "Letters, numbers, . _ - only (no spaces), e.g. Hostinger or Scalemax");
export const AUTH = z.object({
  authType: z.enum(["bearer", "header", "query", "basic", "none"]).default("bearer"),
  authName: z.string().max(80).regex(/^[\w-]*$/).optional(),
  authPrefix: z.string().max(40).optional(),
});
export const view = (row: Record<string, unknown> & { docs: string }, keyHint: string | null) => {
  const { docs, secretId: _s, userId: _u, ...rest } = row;
  return { ...rest, keyHint, docsChars: docs.length };
};

export async function loadApi(userId: string, id: string) {
  const [row] = await db.select().from(schema.apiConnections).where(and(eq(schema.apiConnections.id, id), eq(schema.apiConnections.userId, userId)));
  if (!row) throw new ApiError(404, "API not found");
  return row;
}
