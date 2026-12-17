"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api } from "@/lib/client/api";
import { Badge, Button, Card, ErrorText, Field, Header, Input, Page } from "@/components/ui";
import { ApiConnections } from "@/components/ApiConnections";
import { LLM_SERVICES, type LlmService } from "@/lib/catalog";
import { AppUpdate } from "@/components/AppUpdate";
import { People } from "@/components/People";
import { SwitchServer } from "@/components/SwitchServer";
import { McpCatalog } from "@/components/McpCatalog";

interface Provider { id: string; kind: string; label: string; baseUrl: string | null; model: string; isDefault: boolean; keyHint: string | null; options: Record<string, unknown> }
interface Connector { id: string; name: string; url: string; enabled: boolean; autoApproveReads: boolean; tokenHint: string | null; authType: "token" | "oauth"; signedIn: boolean }
interface Gateway { id: string; label: string; url: string; technicianMode: "off" | "ask" | "auto"; shared: boolean }
interface Github { connected: boolean; login: string | null; method: string | null; oauthAvailable: boolean }

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between px-1">
        <h2 className="text-[13px] font-semibold uppercase tracking-wide text-zinc-500">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const select = "min-h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3";

interface DetectedProvider {
  service: string;
  label: string;
  keyOk: boolean;
  keyType: string | null;
  balance: string | null;
  models: Array<{ id: string; kind: "anthropic" | "openai_compatible"; baseUrl: string | null }>;
  recommended: string | null;
  notes: string[];
}

/** ScaleMax (the default): paste the key and everything else is worked out — service, endpoint, protocol and models. */
function QuickProvider({ service, onDone }: { service: LlmService; onDone: () => void }) {
  const [apiKey, setApiKey] = useState("");
  const [found, setFound] = useState<DetectedProvider | null>(null);
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState<"detect" | "save" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const detect = useCallback(async (key: string) => {
    setErr(null);
    setBusy("detect");
    try {
      const d = await api<DetectedProvider>("/api/providers/detect", { body: { apiKey: key, service: service.id } });
      setFound(d);
      setModel(d.recommended ?? "");
      return d;
    } catch (e) {
      setErr((e as Error).message);
      return null;
    } finally {
      setBusy(null);
    }
  }, []);

  // Detect as soon as a whole key is pasted.
  useEffect(() => {
    const key = apiKey.trim();
    setFound(null);
    if (key.length < 16) return;
    const t = setTimeout(() => void detect(key), 500);
    return () => clearTimeout(t);
  }, [apiKey, detect, service.id]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const d = found ?? (await detect(apiKey.trim()));
    if (!d) return;
    if (!d.keyOk) return setErr(d.notes[0] ?? "That key didn't work");
    const m = d.models.find((x) => x.id === (model || d.recommended));
    if (!m) return setErr("Pick a model");
    setBusy("save");
    try {
      await api("/api/providers", {
        body: {
          kind: m.kind,
          label: `${d.label} · ${m.id}`.slice(0, 80),
          model: m.id,
          baseUrl: m.baseUrl,
          apiKey: apiKey.trim(),
          options: m.kind === "anthropic" ? { effort: "high" } : {},
        },
      });
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-xs text-zinc-400">
        {service.blurb}.{" "}
        <a className="text-sky-400 underline" href={service.keyUrl} target="_blank" rel="noreferrer">Get a {service.name} key</a>
      </p>
      <Field label="API key" hint="Paste the key; the endpoint, models and protocol are detected. Keys from other services are recognised too.">
        <Input type="password" required value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off" placeholder="Paste key" />
      </Field>
      {busy === "detect" && <p className="text-sm text-zinc-400">Checking the key…</p>}
      {found && (
        <div className="space-y-2 rounded-xl border border-white/10 p-3 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            <b>{found.service}</b>
            <Badge tone={found.keyOk ? "green" : "red"}>{found.keyOk ? "key works" : "key not accepted"}</Badge>
            {found.keyType && <span className="text-xs text-zinc-400">{found.keyType}</span>}
          </p>
          {found.balance && <p className="text-xs text-zinc-400">{found.balance}</p>}
          {found.notes.map((n) => <p key={n} className="text-xs text-zinc-400">{n}</p>)}
          {found.models.length > 0 && (
            <Field label={`Model (${found.models.length} available)`}>
              <select className={select} value={model} onChange={(e) => setModel(e.target.value)}>
                {found.models.map((m) => <option key={m.id} value={m.id}>{m.id}{m.id === found.recommended ? " (recommended)" : ""}</option>)}
              </select>
            </Field>
          )}
        </div>
      )}
      <ErrorText>{err}</ErrorText>
      <Button type="submit" className="w-full" disabled={!!busy || (found !== null && !found.keyOk)}>
        {busy === "save" ? "Saving…" : "Save provider"}
      </Button>
    </form>
  );
}

function ProviderForm({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<string>("scalemax");
  const service = LLM_SERVICES.find((x) => x.id === mode);
  const kind = mode === "manual_anthropic" ? "anthropic" : "openai_compatible";
  const [label, setLabel] = useState("Claude");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("claude-opus-5-5");
  const [apiKey, setApiKey] = useState("");
  const [effort, setEffort] = useState("high");
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      await api("/api/providers", {
        body: {
          kind,
          label,
          model,
          baseUrl: baseUrl || null,
          apiKey: apiKey || undefined,
          options: kind === "anthropic" ? { effort } : {},
        },
      });
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  return (
    <Card>
      <div className="space-y-3">
        <Field label="Service">
          <select
            className={select}
            value={mode}
            onChange={(e) => {
              const k = e.target.value;
              setMode(k);
              setLabel(k === "manual_anthropic" ? "Claude-compatible" : "OpenAI-compatible");
              setModel(k === "manual_anthropic" ? "claude-opus-5-5" : "");
            }}
          >
            {LLM_SERVICES.map((x) => (
              <option key={x.id} value={x.id}>{x.id === "scalemax" ? `${x.name} (default)` : x.name}</option>
            ))}
            <option value="manual_openai">Other OpenAI-compatible API (enter URL and model)</option>
            <option value="manual_anthropic">Other Anthropic-compatible API (enter URL and model)</option>
          </select>
        </Field>
        {service ? (
          <QuickProvider key={service.id} service={service} onDone={onDone} />
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <Field label="Label"><Input required value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
            <Field
              label={kind === "anthropic" ? "Base URL (optional)" : "Base URL"}
              hint={kind === "anthropic" ? "Leave empty for api.anthropic.com" : "e.g. https://api.openai.com/v1 or https://openrouter.ai/api/v1"}
            >
              <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} required={kind !== "anthropic"} type="url" autoCapitalize="off" />
            </Field>
            <Field label="Model"><Input required value={model} onChange={(e) => setModel(e.target.value)} autoCapitalize="off" autoCorrect="off" /></Field>
            <Field label="API key" hint="Encrypted on the server; never sent back to this device.">
              <Input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} required={kind === "anthropic"} autoComplete="off" />
            </Field>
            {kind === "anthropic" && (
              <Field label="Effort">
                <select className={select} value={effort} onChange={(e) => setEffort(e.target.value)}>
                  {["low", "medium", "high", "xhigh", "max"].map((x) => <option key={x}>{x}</option>)}
                </select>
              </Field>
            )}
            <ErrorText>{err}</ErrorText>
            <Button type="submit" className="w-full">Save provider</Button>
          </form>
        )}
      </div>
    </Card>
  );
}

export default function Settings() {
  const router = useRouter();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [gateways, setGateways] = useState<Gateway[]>([]);
  const [github, setGithub] = useState<Github | null>(null);
  const [adding, setAdding] = useState<"provider" | "mcp" | "gateway" | null>(null);
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [pat, setPat] = useState("");
  const [mcpNote, setMcpNote] = useState<string | null>(null);
  // Back from an MCP sign-in page: /settings?mcp=connected:Name | denied:… | error:…
  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get("mcp");
    if (!v) return;
    const [kind, ...rest] = v.split(":");
    const text = rest.join(":");
    setMcpNote(kind === "connected" ? `✓ ${text} connected. Its tools are now available in chats.` : kind === "denied" ? `Sign-in was cancelled (${text}).` : `Sign-in failed: ${text}`);
    window.history.replaceState(null, "", "/settings#mcp");
  }, []);
  const [gw, setGw] = useState({ label: "My VPS", url: "", secret: "" });
  const [me, setMe] = useState<{ email: string; isOwner: boolean } | null>(null);
  useEffect(() => {
    api<{ user: { email: string; isOwner: boolean } | null }>("/api/auth/state").then((s) => setMe(s.user)).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    const [p, c, g, h] = await Promise.all([
      api<{ providers: Provider[] }>("/api/providers"),
      api<{ connectors: Connector[] }>("/api/mcp"),
      api<{ gateways: Gateway[] }>("/api/gateways"),
      api<Github>("/api/github"),
    ]);
    setProviders(p.providers);
    setConnectors(c.connectors);
    setGateways(g.gateways);
    setGithub(h);
  }, []);
  useEffect(() => {
    void load().catch((e) => setErr(e.message));
    const q = new URLSearchParams(window.location.search).get("github");
    if (q) setMsg((m) => ({ ...m, github: q === "connected" ? "GitHub connected" : `GitHub: ${q.replace(/_/g, " ")}` }));
  }, [load]);

  const act = (key: string, fn: () => Promise<unknown>, ok?: (r: unknown) => string) => async () => {
    setErr(null);
    try {
      const r = await fn();
      if (ok) setMsg((m) => ({ ...m, [key]: ok(r) }));
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <Page>
      <Header title="Settings" />
      <div className="space-y-6 p-3">
        <ErrorText>{err}</ErrorText>

        <Section title="Model providers" action={<Button variant="ghost" className="min-h-8 px-2 text-[14px]" onClick={() => setAdding(adding === "provider" ? null : "provider")}>{adding === "provider" ? "Cancel" : "Add"}</Button>}>
          {adding === "provider" && <ProviderForm onDone={() => { setAdding(null); void load(); }} />}
          {providers.map((p) => (
            <Card key={p.id} className="space-y-2">
              <div className="flex items-center gap-2">
                <p className="flex-1 font-medium">{p.label}</p>
                {p.isDefault && <Badge tone="sky">default</Badge>}
                <Badge>{p.kind === "anthropic" ? "Anthropic" : "OpenAI-compat"}</Badge>
              </div>
              <p className="break-all text-[13px] text-zinc-400">{p.model}{p.baseUrl ? ` @ ${p.baseUrl}` : ""} · key {p.keyHint ?? "none"}</p>
              {msg[p.id] && <p className="text-[12px] text-zinc-400">{msg[p.id]}</p>}
              <div className="flex flex-wrap gap-2">
                <Button variant="subtle" className="min-h-9 text-[13px]" onClick={act(p.id, () => api(`/api/providers/${p.id}/test`, { body: {} }), (r) => {
                  const t = r as { ok: boolean; error?: string; models?: string[]; modelFound?: boolean };
                  return t.ok ? `✓ Connected · ${t.models?.length ?? 0} models${t.modelFound === false ? " · model not listed" : ""}` : `✗ ${t.error}`;
                })}>Test</Button>
                {!p.isDefault && <Button variant="subtle" className="min-h-9 text-[13px]" onClick={act(p.id, () => api(`/api/providers/${p.id}`, { method: "PATCH", body: { isDefault: true } }))}>Make default</Button>}
                <Button variant="subtle" className="min-h-9 text-[13px] text-red-300" onClick={act(p.id, () => api(`/api/providers/${p.id}`, { method: "DELETE" }))}>Remove</Button>
              </div>
            </Card>
          ))}
          {providers.length === 0 && adding !== "provider" && <p className="px-1 text-[13px] text-zinc-500">Add an Anthropic API key or any OpenAI-compatible endpoint.</p>}
        </Section>

        <Section title="GitHub">
          <Card className="space-y-3">
            {github?.connected ? (
              <div className="flex items-center gap-2">
                <p className="flex-1">Connected as <span className="font-medium">@{github.login}</span> <span className="text-[12px] text-zinc-500">({github.method})</span></p>
                <Button variant="subtle" className="min-h-9 text-[13px] text-red-300" onClick={act("github", () => api("/api/github", { method: "DELETE" }))}>Disconnect</Button>
              </div>
            ) : (
              <>
                {github?.oauthAvailable && <a href="/api/github/oauth/start" className="flex min-h-11 items-center justify-center rounded-xl bg-white text-[15px] font-medium text-black">Connect with GitHub</a>}
                <form onSubmit={(e) => { e.preventDefault(); void act("github", () => api("/api/github", { body: { token: pat } }), () => "Connected")().then(() => setPat("")); }} className="space-y-2">
                  <Field label="Personal access token" hint="Fine-grained token with Contents and Pull requests read/write on the repos you want to use.">
                    <Input type="password" value={pat} onChange={(e) => setPat(e.target.value)} autoComplete="off" />
                  </Field>
                  <Button type="submit" variant="subtle" className="w-full" disabled={pat.length < 10}>Save token</Button>
                </form>
              </>
            )}
            {msg.github && <p className="text-[12px] text-zinc-400">{msg.github}</p>}
          </Card>
        </Section>

        <Section title="VPS environment gateways" action={<Button variant="ghost" className="min-h-8 px-2 text-[14px]" onClick={() => setAdding(adding === "gateway" ? null : "gateway")}>{adding === "gateway" ? "Cancel" : "Add"}</Button>}>
          {adding === "gateway" && (
            <Card>
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act("gw", () => api("/api/gateways", { body: gw }))().then(() => setAdding(null)); }}>
                <Field label="Label"><Input value={gw.label} onChange={(e) => setGw({ ...gw, label: e.target.value })} /></Field>
                <Field label="Gateway URL" hint="Put the gateway behind HTTPS (e.g. Caddy) on your VPS."><Input type="url" required value={gw.url} onChange={(e) => setGw({ ...gw, url: e.target.value })} placeholder="https://vps.example.com" autoCapitalize="off" /></Field>
                <Field label="Shared secret (RD_GATEWAY_SECRET)" hint="At least 32 characters. Encrypted at rest."><Input type="password" required minLength={32} value={gw.secret} onChange={(e) => setGw({ ...gw, secret: e.target.value })} autoComplete="off" /></Field>
                <Button type="submit" className="w-full">Save gateway</Button>
              </form>
            </Card>
          )}
          {gateways.map((g) => g.shared ? (
            <Card key={g.id} className="space-y-1">
              <p className="font-medium">{g.label} <Badge tone="sky">shared</Badge></p>
              <p className="text-[13px] text-zinc-400">You were invited to this server: create projects on it from Projects. Its owner looks after the server itself.</p>
            </Card>
          ) : (
            <Card key={g.id} className="space-y-2">
              <p className="font-medium">{g.label}</p>
              <p className="break-all text-[13px] text-zinc-400">{g.url}</p>
              {msg[g.id] && <p className="text-[12px] text-zinc-400">{msg[g.id]}</p>}
              <div className="flex gap-2">
                <Button variant="subtle" className="min-h-9 text-[13px]" onClick={act(g.id, () => api(`/api/gateways/${g.id}/test`, { body: {} }), (r) => {
                  const t = r as { ok: boolean; error?: string; environments?: number; hostExec?: boolean };
                  return t.ok
                    ? `✓ Authenticated · ${t.environments} environments · server commands ${t.hostExec ? "available" : "not enabled (RD_HOST_EXEC=1 on the gateway)"}`
                    : `✗ ${t.error}`;
                })}>Test</Button>
                <Button variant="subtle" className="min-h-9 text-[13px] text-red-300" onClick={act(g.id, () => api(`/api/gateways/${g.id}`, { method: "DELETE" }))}>Remove</Button>
              </div>
              <div className="space-y-2 border-t border-white/10 pt-2">
                <Field label="Technician" hint="Diagnoses and fixes this server with your default model. The watchdog on the server sends it problems automatically.">
                  <select className={select} value={g.technicianMode} onChange={(e) => void act(g.id, () => api(`/api/gateways/${g.id}`, { method: "PATCH", body: { technicianMode: e.target.value } }), () => "Technician mode saved")()}>
                    <option value="ask">Ask me before changing the server (read-only commands run)</option>
                    <option value="auto">Fix on its own (only destructive commands need approval)</option>
                    <option value="off">Off (no server commands)</option>
                  </select>
                </Field>
                <Button variant="subtle" className="w-full" disabled={g.technicianMode === "off"} onClick={async () => {
                  setErr(null);
                  try {
                    const t = await api<{ id: string }>("/api/technician", { body: { gatewayId: g.id } });
                    router.push(`/chat/${t.id}`);
                  } catch (e) { setErr((e as Error).message); }
                }}>Open technician</Button>
                <Button variant="subtle" className="w-full" disabled={g.technicianMode === "off"} onClick={() => router.push(`/terminal?gateway=${g.id}`)}>Open terminal</Button>
              </div>
              {g.technicianMode !== "off" && <AppUpdate gatewayId={g.id} />}
            </Card>
          ))}
        </Section>

        <Section title="MCP connectors" action={<Button variant="ghost" className="min-h-8 px-2 text-[14px]" onClick={() => setAdding(adding === "mcp" ? null : "mcp")}>{adding === "mcp" ? "Done" : "Add"}</Button>}>
          {mcpNote && <p className="px-1 text-[13px] text-zinc-300">{mcpNote}</p>}
          {(adding === "mcp" || connectors.length === 0) && <McpCatalog added={connectors.map((c) => c.url)} onDone={() => { setAdding(null); void load(); }} />}
          {connectors.map((c) => (
            <Card key={c.id} className="space-y-2">
              <div className="flex items-center gap-2">
                <p className="flex-1 font-medium">{c.name}</p>
                {c.authType === "oauth" && <Badge tone={c.signedIn ? "sky" : "amber"}>{c.signedIn ? "signed in" : "not signed in"}</Badge>}
                <Badge tone={c.enabled ? "green" : "zinc"}>{c.enabled ? "on" : "off"}</Badge>
              </div>
              <p className="break-all text-[13px] text-zinc-400">{c.url}</p>
              <label className="flex items-center gap-2 text-[13px] text-zinc-300">
                <input type="checkbox" checked={c.autoApproveReads} onChange={act(c.id, () => api(`/api/mcp/${c.id}`, { method: "PATCH", body: { autoApproveReads: !c.autoApproveReads } }))} />
                Run read-only tools without asking
              </label>
              {msg[c.id] && <p className="whitespace-pre-wrap text-[12px] text-zinc-400">{msg[c.id]}</p>}
              <div className="flex flex-wrap gap-2">
                <Button variant="subtle" className="min-h-9 text-[13px]" onClick={act(c.id, () => api(`/api/mcp/${c.id}/test`, { body: {} }), (r) => {
                  const t = r as { ok: boolean; error?: string; tools?: Array<{ name: string; readOnly: boolean; destructive: boolean }> };
                  return t.ok ? `✓ ${t.tools?.length} tools: ${t.tools?.map((x) => `${x.name}${x.readOnly ? " (read)" : x.destructive ? " (destructive)" : ""}`).join(", ")}` : `✗ ${t.error}`;
                })}>Test</Button>
                {c.authType === "oauth" && (
                  <Button variant={c.signedIn ? "subtle" : "primary"} className="min-h-9 text-[13px]" onClick={act(c.id, async () => {
                    const r = await api<{ authorizeUrl: string | null }>(`/api/mcp/${c.id}/oauth`, { body: {} });
                    if (r.authorizeUrl) window.location.href = r.authorizeUrl;
                  }, () => "Still signed in.")}>{c.signedIn ? "Sign in again" : "Sign in"}</Button>
                )}
                <Button variant="subtle" className="min-h-9 text-[13px]" onClick={act(c.id, () => api(`/api/mcp/${c.id}`, { method: "PATCH", body: { enabled: !c.enabled } }))}>{c.enabled ? "Disable" : "Enable"}</Button>
                <Button variant="subtle" className="min-h-9 text-[13px] text-red-300" onClick={act(c.id, () => api(`/api/mcp/${c.id}`, { method: "DELETE" }))}>Remove</Button>
              </div>
            </Card>
          ))}
        </Section>

        <ApiConnections />

        {me?.isOwner && (
          <Section title="People">
            <People />
          </Section>
        )}

        <Section title="Account">
          {me && <p className="px-1 text-[13px] text-zinc-500">Signed in as {me.email}{me.isOwner ? " (owner)" : ""}</p>}
          <Button variant="subtle" className="w-full" onClick={async () => { await api("/api/auth/logout", { body: {} }); router.replace("/login"); }}>Sign out</Button>
          <SwitchServer />
        </Section>
      </div>
    </Page>
  );
}
