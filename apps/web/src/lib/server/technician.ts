import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "./db";
import { ApiError } from "./http";

/** The most recent technician chat for a server, or a new one with the user's default model provider. */
export async function technicianThread(userId: string, gatewayId: string, { fresh = false } = {}) {
  const [gw] = await db.select().from(schema.gateways).where(and(eq(schema.gateways.id, gatewayId), eq(schema.gateways.userId, userId)));
  if (!gw) throw new ApiError(404, "Gateway not found");
  if (gw.shared) throw new ApiError(403, "This is a shared server: only its owner has the technician.");
  if (!fresh) {
    const [existing] = await db
      .select()
      .from(schema.threads)
      .where(and(eq(schema.threads.userId, userId), eq(schema.threads.kind, "technician"), eq(schema.threads.gatewayId, gatewayId)))
      .orderBy(desc(schema.threads.updatedAt))
      .limit(1);
    // Kept even when its model was removed: the next run carries on with the default model.
    if (existing) return existing;
  }
  const providers = await db.select().from(schema.providerConfigs).where(eq(schema.providerConfigs.userId, userId));
  const provider = providers.find((p) => p.isDefault) ?? providers[0];
  if (!provider) throw new ApiError(400, "Add a model provider in Settings first: the technician uses it to work out fixes");
  const [thread] = await db
    .insert(schema.threads)
    .values({
      userId,
      kind: "technician",
      gatewayId,
      providerConfigId: provider.id,
      providerKind: provider.kind,
      title: `Technician · ${gw.label}`,
    })
    .returning();
  return thread!;
}

export interface TechnicianReport {
  domain?: string;
  https?: string;
  cert_days?: number | null;
  disk_free_mb?: number;
  last_backup?: string;
  problems: string[];
  actions?: string[];
}

/** The message the watchdog's report becomes in the technician chat. */
export function reportMessage(r: TechnicianReport) {
  const facts = [
    r.domain && `domain ${r.domain}`,
    r.https && `HTTPS ${r.https}`,
    r.cert_days != null && `certificate valid ${r.cert_days} more days`,
    r.disk_free_mb != null && `${r.disk_free_mb} MB disk free`,
    r.last_backup && `last backup ${r.last_backup}`,
  ].filter(Boolean);
  return [
    "Automatic report from the server watchdog (technician.sh). It found problems it could not fix on its own:",
    ...r.problems.map((p) => `- ${p}`),
    facts.length ? `\nState: ${facts.join(", ")}.` : "",
    r.actions?.length ? `\nWhat the watchdog already did:\n${r.actions.map((a) => `- ${a}`).join("\n")}` : "",
    "\nFind the cause on the server, fix it if it is safe, check that it worked, and give me a short summary of the cause and the fix.",
  ]
    .filter(Boolean)
    .join("\n");
}
