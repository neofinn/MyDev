import "server-only";
import { and, eq } from "drizzle-orm";
import { db, schema } from "./db";
import { GatewayClient } from "./gateway-client";
import { ApiError } from "./http";

/** The user's gateway, checked to allow commands on its host (host exec on, technician not turned off). */
export async function hostGateway(userId: string, gatewayId: string) {
  const [row] = await db.select().from(schema.gateways).where(and(eq(schema.gateways.id, gatewayId), eq(schema.gateways.userId, userId)));
  if (!row) throw new ApiError(404, "Gateway not found");
  if (row.shared) throw new ApiError(403, "This is a shared server: only its owner can run server commands.");
  if (row.technicianMode === "off") throw new ApiError(403, "Server commands are off for this server (Settings → Technician).");
  const gw = await GatewayClient.forGateway(userId, row.id);
  if (!(await gw.hostInfo()).hostExec)
    throw new ApiError(409, "This server's gateway doesn't allow server commands (set RD_HOST_EXEC=1 in deploy/hostinger/.env and run update.sh).");
  return { row, gw };
}

/** Run a script on the host and collect its output. */
export async function runOnHost(gw: GatewayClient, command: string, timeoutSec = 60, signal?: AbortSignal) {
  let out = "";
  let code: number | null = null;
  for await (const f of gw.hostExec({ command, timeoutSec }, signal)) {
    if (f.type === "stdout" || f.type === "stderr") out += f.data;
    else if (f.type === "exit") code = f.code;
    else if (f.type === "error") throw new ApiError(502, f.message);
  }
  return { out, code };
}
