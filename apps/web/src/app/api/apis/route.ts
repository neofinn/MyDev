import { NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/lib/server/db";
import { audit, requireUser } from "@/lib/server/auth";
import { ApiError, body, route } from "@/lib/server/http";
import { putSecret, secretHint } from "@/lib/server/secrets";
import { assertSafeOutboundUrl } from "@/lib/server/url-guard";
import { fetchDocs, listApiConnections } from "@/lib/server/api-connections";
import { AUTH, NAME, view } from "./shared";

export const GET = route(async (req: Request) => {
  const user = await requireUser(req);
  const rows = await listApiConnections(user.id);
  return NextResponse.json({ apis: await Promise.all(rows.map(async (r) => view(r, await secretHint(user.id, r.secretId)))) });
});

/** Connect an API: base URL, key, and docs (a URL to fetch, or pasted text/OpenAPI). */
export const POST = route(async (req: Request) => {
  const user = await requireUser(req);
  const b = await body(
    req,
    AUTH.extend({
      name: NAME,
      baseUrl: z.string().url().max(500),
      key: z.string().max(8192).optional(),
      description: z.string().max(500).optional(),
      docsUrl: z.string().url().max(1000).optional(),
      docs: z.string().max(2_000_000).optional(),
      autoApproveReads: z.boolean().optional(),
    }),
  );
  if ((b.authType === "header" || b.authType === "query") && !b.authName) throw new ApiError(400, "Give the header or query parameter name for the key");
  await assertSafeOutboundUrl(b.baseUrl);
  const existing = await listApiConnections(user.id);
  if (existing.some((e) => e.name.toLowerCase() === b.name.toLowerCase())) throw new ApiError(409, `An API named ${b.name} already exists`);
  const docs = b.docs?.trim() ? b.docs : b.docsUrl ? await fetchDocs(b.docsUrl) : "";
  const secretId = b.key ? await putSecret(user.id, "api_key", b.key) : null;
  const [row] = await db
    .insert(schema.apiConnections)
    .values({
      userId: user.id,
      name: b.name,
      baseUrl: b.baseUrl.replace(/\/+$/, ""),
      authType: b.authType,
      authName: b.authName || null,
      authPrefix: b.authPrefix || null,
      secretId,
      description: b.description ?? "",
      docsUrl: b.docsUrl ?? null,
      docs,
      docsFetchedAt: docs ? new Date() : null,
      autoApproveReads: b.autoApproveReads ?? true,
    })
    .returning({ id: schema.apiConnections.id });
  await audit(user.id, "api.create", row!.id, { baseUrl: b.baseUrl, docsChars: docs.length });
  return NextResponse.json({ id: row!.id, docsChars: docs.length }, { status: 201 });
});
