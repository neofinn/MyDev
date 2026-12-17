import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { HostUploadRequest } from "@relaydock/shared";
import { requireUser } from "@/lib/server/auth";
import { db, schema } from "@/lib/server/db";
import { GatewayClient } from "@/lib/server/gateway-client";
import { ApiError, body, route } from "@/lib/server/http";

/**
 * One chunk of a file the owner attaches in the technician chat (a video, a zipped repo...), passed on to the server.
 * The browser sends the file in order, 6 MB at a time; it lands on the server under the gateway's uploads directory.
 */
export const POST = route(async (req: Request) => {
  const user = await requireUser(req);
  const b = await body(req, HostUploadRequest.extend({ gatewayId: z.string().uuid() }));
  const [gw] = await db.select().from(schema.gateways).where(and(eq(schema.gateways.id, b.gatewayId), eq(schema.gateways.userId, user.id)));
  if (!gw) throw new ApiError(404, "Gateway not found");
  if (gw.shared) throw new ApiError(403, "This is a shared server: only its owner can upload to it.");
  if (gw.technicianMode === "off") throw new ApiError(403, "The technician is turned off for this server (Settings → Technician).");
  const gateway = await GatewayClient.forGateway(user.id, gw.id);
  const { uploadId, name, offset, data } = b;
  return NextResponse.json(await gateway.hostUpload({ uploadId, name, offset, data }));
});
