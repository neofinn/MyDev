import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { body, route } from "@/lib/server/http";
import { detectProvider } from "@/lib/server/provider-detect";

/** Paste a key (and optionally the service's address): find the service, endpoint, protocol and models. Stores nothing. */
export const POST = route(async (req: Request) => {
  await requireUser(req);
  const b = await body(req, z.object({ apiKey: z.string().trim().min(8).max(4096), service: z.string().max(40).optional(), baseUrl: z.string().url().max(500).nullish() }));
  return NextResponse.json(await detectProvider(b.apiKey, { service: b.service, baseUrl: b.baseUrl }));
});
