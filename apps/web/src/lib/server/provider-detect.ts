import "server-only";
import { assertSafeOutboundUrl } from "./url-guard";

/**
 * Work out a model provider from just an API key: which service it belongs to, which endpoint and protocol to use,
 * which models the key can call and a good default. ScaleMax is the default for keys no other service claims.
 */

export type ProviderKind = "anthropic" | "openai_compatible";
export interface DetectedModel {
  id: string;
  kind: ProviderKind;
  baseUrl: string | null;
}
export interface DetectedProvider {
  service: string;
  label: string;
  keyOk: boolean;
  keyType: string | null;
  balance: string | null;
  models: DetectedModel[];
  recommended: string | null;
  notes: string[];
}

const SCALEMAX = "https://api.scalemax.pro";

/** Models best reached through the native Anthropic Messages protocol (full tool use, thinking, caching). */
export const isClaudeModel = (id: string) => /^(claude|fable)-/i.test(id);
/** Chat models only: image, video and embedding models can't drive the assistant. */
export const isChatModel = (id: string) => !/(image|video|embedding|veo|seedance|nano-banana|muse-|tts|whisper|dall-e|moderation|codex-auto-review)/i.test(id);

/** Best default: newest Claude Opus, then Sonnet, then Fable, then a GPT, then whatever comes first. */
export function pickModel(ids: string[]): string | null {
  const chat = ids.filter(isChatModel);
  const ver = (id: string) => (id.match(/(\d+)[.-](\d+)/) ?? id.match(/(\d+)/))?.slice(1).map(Number) ?? [0];
  const newest = (re: RegExp) =>
    chat
      .filter((m) => re.test(m))
      .sort((a, b) => {
        const [x, y] = [ver(a), ver(b)];
        return (y[0]! - x[0]!) || ((y[1] ?? 0) - (x[1] ?? 0)) || a.length - b.length;
      })[0];
  return newest(/^claude-opus/) ?? newest(/^claude-sonnet/) ?? newest(/^fable/) ?? newest(/^gpt-/) ?? chat[0] ?? null;
}

async function getJson(url: string, headers: Record<string, string>) {
  await assertSafeOutboundUrl(url);
  try {
    const r = await fetch(url, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(10_000) });
    let json: unknown = null;
    try {
      json = await r.json();
    } catch {
      /* not JSON */
    }
    return { status: r.status, ok: r.ok, json };
  } catch {
    return { status: 0, ok: false, json: null };
  }
}

const ids = (j: unknown) =>
  ((j as { data?: Array<{ id?: unknown }> } | null)?.data ?? []).map((m) => m.id).filter((x): x is string => typeof x === "string");

/** "12.50 credit" style summary from a usage/balance response, whatever its exact shape. */
export function balanceFrom(j: unknown): string | null {
  const found: string[] = [];
  const walk = (o: unknown, path: string, depth: number) => {
    if (!o || typeof o !== "object" || depth > 3) return;
    for (const [k, v] of Object.entries(o)) {
      const name = path ? `${path}.${k}` : k;
      if ((typeof v === "number" || (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v))) && /(remain|balance|credit|available|left)/i.test(k)) found.push(`${name}: ${v}`);
      else walk(v, name, depth + 1);
    }
  };
  walk(j, "", 0);
  return found.slice(0, 3).join(" · ") || null;
}

async function scalemax(key: string): Promise<DetectedProvider | null> {
  const bearer = { authorization: `Bearer ${key}` };
  // Credit keys live under /v1, token-pack keys under /token/v1; a key only works at its own origin.
  for (const [prefix, keyType] of [["", "API-credit key"], ["/token", "token-pack key"]] as const) {
    const usage = await getJson(`${SCALEMAX}${prefix}/v1/usage`, bearer);
    if (!usage.ok) continue;
    const models = await getJson(`${SCALEMAX}${prefix}/v1/models`, bearer);
    const list = ids(models.json).filter(isChatModel);
    return {
      service: "ScaleMax",
      label: "ScaleMax",
      keyOk: true,
      keyType,
      balance: balanceFrom(usage.json),
      models: list.map((id) => (isClaudeModel(id) ? { id, kind: "anthropic", baseUrl: `${SCALEMAX}${prefix}` } : { id, kind: "openai_compatible", baseUrl: `${SCALEMAX}${prefix}/v1` })),
      recommended: pickModel(list),
      notes: [`ScaleMax ${keyType}. Claude models use the native Anthropic protocol; others use the OpenAI-compatible one.`],
    };
  }
  return null;
}

async function openaiStyle(service: string, baseUrl: string, key: string): Promise<DetectedProvider | null> {
  const r = await getJson(`${baseUrl}/models`, { authorization: `Bearer ${key}` });
  if (!r.ok) return null;
  const list = ids(r.json).filter(isChatModel);
  return { service, label: service, keyOk: true, keyType: null, balance: null, models: list.map((id) => ({ id, kind: "openai_compatible", baseUrl })), recommended: pickModel(list), notes: [] };
}

async function anthropic(key: string): Promise<DetectedProvider | null> {
  const r = await getJson("https://api.anthropic.com/v1/models?limit=100", { "x-api-key": key, "anthropic-version": "2023-06-01" });
  if (!r.ok) return null;
  const list = ids(r.json);
  return { service: "Anthropic", label: "Claude", keyOk: true, keyType: null, balance: null, models: list.map((id) => ({ id, kind: "anthropic", baseUrl: null })), recommended: pickModel(list), notes: [] };
}

const BY_PREFIX: Array<[RegExp, (k: string) => Promise<DetectedProvider | null>]> = [
  [/^sk-ant-/, anthropic],
  [/^sk-or-/, (k) => openaiStyle("OpenRouter", "https://openrouter.ai/api/v1", k)],
  [/^gsk_/, (k) => openaiStyle("Groq", "https://api.groq.com/openai/v1", k)],
  [/^xai-/, (k) => openaiStyle("xAI", "https://api.x.ai/v1", k)],
  [/^sk-(proj|svcacct)-/, (k) => openaiStyle("OpenAI", "https://api.openai.com/v1", k)],
];

/** Detect from a key alone, or from a key plus the service's base URL (any OpenAI-compatible service). */
export async function detectProvider(key: string, baseUrl?: string | null): Promise<DetectedProvider> {
  if (baseUrl) {
    const base = baseUrl.replace(/\/+$/, "");
    if (/scalemax\.pro/.test(base)) {
      const s = await scalemax(key);
      if (s) return s;
    }
    const host = new URL(base).hostname.replace(/^api\./, "").split(".")[0] ?? "API";
    const name = host.charAt(0).toUpperCase() + host.slice(1);
    const found = (await openaiStyle(name, base, key)) ?? (base.endsWith("/v1") ? null : await openaiStyle(name, `${base}/v1`, key));
    if (found) return found;
  } else {
    for (const [re, fn] of BY_PREFIX) {
      if (!re.test(key)) continue;
      const found = await fn(key);
      if (found) return found;
    }
    // Anything else: ScaleMax first (the default), then OpenAI for plain sk- keys.
    const s = await scalemax(key);
    if (s) return s;
    if (/^sk-/.test(key)) {
      const o = await openaiStyle("OpenAI", "https://api.openai.com/v1", key);
      if (o) return o;
    }
  }
  return {
    service: baseUrl ? "Unknown" : "ScaleMax",
    label: "ScaleMax",
    keyOk: false,
    keyType: null,
    balance: null,
    models: [],
    recommended: null,
    notes: [baseUrl ? "That key didn't work at that address." : "That key wasn't accepted by ScaleMax or any service we know. Check it was copied in full, or pick another Type above."],
  };
}
