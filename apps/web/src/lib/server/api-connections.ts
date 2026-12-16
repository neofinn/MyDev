import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "./db";
import { getSecret } from "./secrets";
import { ApiError } from "./http";
import { assertSafeOutboundUrl } from "./url-guard";

export type ApiConnection = typeof schema.apiConnections.$inferSelect;

const DOCS_MAX_BYTES = 8_000_000;
const DOCS_STORED_LIMIT = 2_000_000;

export async function listApiConnections(userId: string, onlyEnabled = false) {
  const rows = await db
    .select()
    .from(schema.apiConnections)
    .where(onlyEnabled ? and(eq(schema.apiConnections.userId, userId), eq(schema.apiConnections.enabled, true)) : eq(schema.apiConnections.userId, userId))
    .orderBy(asc(schema.apiConnections.name));
  return rows;
}

/** Turn an HTML page into readable text: drop scripts/styles/nav, keep headings, code and paragraphs. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, "")
    .replace(/<h([1-6])[^>]*>/gi, (_m, n: string) => `\n\n${"#".repeat(Number(n))} `)
    .replace(/<\/(p|div|li|tr|h[1-6]|pre|section|article|table)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Download API documentation (OpenAPI JSON/YAML, Markdown, or an HTML page) as text. */
export async function fetchDocs(url: string): Promise<string> {
  await assertSafeOutboundUrl(url);
  let res: Response;
  try {
    res = await fetch(url, { headers: { accept: "application/json, text/yaml, text/markdown, text/plain, text/html;q=0.8" }, redirect: "follow", signal: AbortSignal.timeout(20_000) });
  } catch (e) {
    throw new ApiError(400, `Couldn't download the docs: ${(e as Error).message}`);
  }
  if (!res.ok) throw new ApiError(400, `Couldn't download the docs: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > DOCS_MAX_BYTES) throw new ApiError(400, "The docs are larger than 8 MB; paste the relevant part instead");
  const text = buf.toString("utf8");
  const type = res.headers.get("content-type") ?? "";
  let out = type.includes("html") || /^\s*<(!doctype|html)/i.test(text) ? htmlToText(text) : text;
  // OpenAPI/JSON: store minified so big specs fit and stay parseable.
  if (/^\s*[{[]/.test(out)) {
    try {
      out = JSON.stringify(JSON.parse(out));
    } catch {
      /* not JSON after all */
    }
  }
  if (out.length > DOCS_STORED_LIMIT) {
    if (/^\s*[{[]/.test(out)) throw new ApiError(400, "This OpenAPI document is over 2 MB even minified; paste the part you need instead");
    out = out.slice(0, DOCS_STORED_LIMIT);
  }
  return out;
}

interface OpenApiDoc {
  components?: Record<string, Record<string, unknown>>;
  openapi?: string;
  swagger?: string;
  info?: { title?: string; description?: string };
  servers?: Array<{ url?: string }>;
  paths?: Record<string, Record<string, { summary?: string; description?: string; operationId?: string }>>;
}

function parseOpenApi(docs: string): OpenApiDoc | null {
  const t = docs.trim();
  if (!t.startsWith("{")) return null;
  try {
    const j = JSON.parse(t) as OpenApiDoc;
    return j && (j.openapi || j.swagger) && j.paths ? j : null;
  } catch {
    return null;
  }
}

const METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];

/** One line per endpoint, for the model's first look at an OpenAPI document. */
function openApiIndex(doc: OpenApiDoc): string {
  const lines = [`${doc.info?.title ?? "API"} (OpenAPI ${doc.openapi ?? doc.swagger})`];
  if (doc.servers?.length) lines.push(`Servers: ${doc.servers.map((s) => s.url).join(", ")}`);
  for (const [path, ops] of Object.entries(doc.paths ?? {})) {
    for (const m of METHODS) {
      const op = ops?.[m];
      if (op) lines.push(`${m.toUpperCase()} ${path}${op.summary ? ` — ${op.summary}` : op.operationId ? ` — ${op.operationId}` : ""}`);
    }
  }
  return lines.join("\n");
}

function sections(docs: string): string[] {
  // Split on Markdown headings, else on blank-line paragraphs grouped to ~1500 chars.
  const byHeading = docs.split(/\n(?=#{1,6} )/);
  const out: string[] = [];
  for (const part of byHeading) {
    if (part.length <= 3000) {
      out.push(part);
      continue;
    }
    let cur = "";
    for (const para of part.split(/\n{2,}/)) {
      if (cur.length + para.length > 1500 && cur) {
        out.push(cur);
        cur = "";
      }
      cur += (cur ? "\n\n" : "") + para;
    }
    if (cur) out.push(cur);
  }
  return out;
}

/**
 * What the model sees from api_docs: without a query, an overview (the OpenAPI endpoint list, or the start of the
 * docs); with a query, the endpoints or sections that match it best.
 */
export function readDocs(docs: string, query?: string, limit = 24_000): string {
  if (!docs.trim()) return "No documentation was added for this API. Ask the user for the docs URL, or try well-known endpoints carefully with GET.";
  const api = parseOpenApi(docs);
  const terms = (query ?? "").toLowerCase().split(/[^a-z0-9_/{}.-]+/).filter((t) => t.length > 1);
  if (api) {
    if (!terms.length) return openApiIndex(api).slice(0, limit);
    const hits: Array<{ score: number; text: string }> = [];
    for (const [path, ops] of Object.entries(api.paths ?? {})) {
      const heads = METHODS.filter((m) => ops?.[m]).map((m) => `${m.toUpperCase()} ${path}${ops[m]!.summary ? ` — ${ops[m]!.summary}` : ""}`);
      const text = `${heads.join("\n")}\n${JSON.stringify({ [path]: ops })}`;
      const lower = text.toLowerCase();
      const score = terms.reduce((n, t) => n + (lower.split(t).length - 1) + (path.toLowerCase().includes(t) ? 5 : 0), 0);
      if (score) hits.push({ score, text });
    }
    hits.sort((a, b) => b.score - a.score);
    let body = "";
    for (const h of hits) {
      if (body.length + h.text.length > limit * 0.7 && body) break;
      body += (body ? "\n" : "") + h.text;
    }
    // Inline the schemas the matching endpoints refer to ($ref), two levels deep, within the limit.
    const seen = new Set<string>();
    let pending = [...body.matchAll(/"\$ref":"#\/components\/([^"]+)"/g)].map((m) => m[1]!);
    for (let depth = 0; depth < 3 && pending.length; depth++) {
      const next: string[] = [];
      for (const ref of pending) {
        if (seen.has(ref)) continue;
        seen.add(ref);
        const [section, ...rest] = ref.split("/");
        const def = api.components?.[section!]?.[rest.join("/")];
        if (!def) continue;
        const text = `\n#/components/${ref}: ${JSON.stringify(def)}`;
        if (body.length + text.length > limit) continue;
        body += text;
        next.push(...[...text.matchAll(/"\$ref":"#\/components\/([^"]+)"/g)].map((m) => m[1]!));
      }
      pending = next;
    }
    return body || `Nothing matched "${query}". Endpoint list:\n${openApiIndex(api).slice(0, limit)}`;
  }
  if (!terms.length) return docs.slice(0, limit) + (docs.length > limit ? `\n\n[${docs.length - limit} more characters: call api_docs with a query to search them]` : "");
  const scored = sections(docs)
    .map((text) => {
      const lower = text.toLowerCase();
      return { text, score: terms.reduce((n, t) => n + (lower.split(t).length - 1), 0) };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  let out = "";
  for (const s of scored) {
    if (out.length + s.text.length > limit) break;
    out += (out ? "\n\n---\n\n" : "") + s.text;
  }
  return out || `Nothing in the docs matched "${query}". Try other words, or call api_docs without a query for the overview.`;
}

export interface ApiRequestInput {
  method: string;
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: unknown;
}

const BLOCKED_HEADERS = new Set(["authorization", "cookie", "host", "content-length", "proxy-authorization"]);

/** Build the request URL, refusing anything that leaves the connection's base URL. */
export function requestUrl(baseUrl: string, path: string, query?: Record<string, string>): URL {
  const base = new URL(baseUrl);
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith("//")) {
    throw new ApiError(400, "path must be relative to the API's base URL (no scheme or host)");
  }
  const basePath = base.pathname.replace(/\/+$/, "");
  const rel = path.startsWith("/") ? path : `/${path}`;
  const url = new URL(base.origin + basePath + rel);
  if (url.origin !== base.origin || !(url.pathname === basePath || url.pathname.startsWith(`${basePath}/`) || basePath === "")) {
    throw new ApiError(400, "path escapes the API's base URL");
  }
  for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
  return url;
}

/** Call a connected API with its key injected; the key is scrubbed from anything returned. */
export async function callApi(userId: string, conn: ApiConnection, input: ApiRequestInput, signal?: AbortSignal) {
  const url = requestUrl(conn.baseUrl, input.path, input.query);
  await assertSafeOutboundUrl(url.toString());
  const secret = conn.secretId ? await getSecret(userId, conn.secretId) : "";
  const headers: Record<string, string> = { accept: "application/json, text/plain, */*" };
  for (const [k, v] of Object.entries(input.headers ?? {})) {
    if (!BLOCKED_HEADERS.has(k.toLowerCase()) && k.toLowerCase() !== (conn.authName ?? "").toLowerCase()) headers[k] = v;
  }
  if (secret) {
    if (conn.authType === "bearer") headers.authorization = `Bearer ${secret}`;
    else if (conn.authType === "basic") headers.authorization = `Basic ${Buffer.from(secret).toString("base64")}`;
    else if (conn.authType === "header" && conn.authName) headers[conn.authName] = `${conn.authPrefix ?? ""}${secret}`;
    else if (conn.authType === "query" && conn.authName) url.searchParams.set(conn.authName, secret);
  }
  let payload: string | undefined;
  if (input.body !== undefined && input.body !== null && !["GET", "HEAD"].includes(input.method)) {
    if (typeof input.body === "string") payload = input.body;
    else {
      payload = JSON.stringify(input.body);
      headers["content-type"] ??= "application/json";
    }
  }
  const started = Date.now();
  const res = await fetch(url, {
    method: input.method,
    headers,
    body: payload,
    redirect: "manual",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000),
  });
  let text = await res.text();
  if (secret && secret.length >= 6) text = text.split(secret).join("[redacted]");
  const shown = ["content-type", "location", "retry-after", "x-ratelimit-remaining", "x-request-id"]
    .map((h) => [h, res.headers.get(h)] as const)
    .filter(([, v]) => v)
    .map(([h, v]) => `${h}: ${secret && v!.includes(secret) ? "[redacted]" : v}`);
  const shownUrl = conn.authType === "query" && conn.authName ? url.toString().split(secret).join("[redacted]") : url.toString();
  return {
    ok: res.ok,
    status: res.status,
    summary: `${input.method} ${shownUrl} → ${res.status} ${res.statusText} (${Date.now() - started} ms)\n${shown.join("\n")}`,
    body: text,
  };
}
