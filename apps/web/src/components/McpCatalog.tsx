"use client";
import { useMemo, useState, type FormEvent } from "react";
import { api } from "@/lib/client/api";
import { MCP_CATEGORIES, MCP_SERVERS, type McpServer } from "@/lib/catalog";
import { Badge, Button, Card, ErrorText, Field, Input } from "@/components/ui";

const AUTH_LABEL = { none: "no sign-in", oauth: "sign in", token: "token" } as const;
const AUTH_TONE = { none: "green", oauth: "sky", token: "amber" } as const;

/** Connector names become tool prefixes: keep them short and plain. */
const connectorName = (s: McpServer) => s.name.replace(/\s*\(.*\)/, "").replace(/[^\w .-]/g, "").trim();

/** Popular MCP servers, one tap each; plus a form for any other server. */
export function McpCatalog({ added, onDone }: { added: string[]; onDone: () => void }) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string>("All");
  const [busy, setBusy] = useState<string | null>(null);
  const [tokenFor, setTokenFor] = useState<McpServer | null>(null);
  const [token, setToken] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [custom, setCustom] = useState({ name: "", url: "", token: "", oauth: false });

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return MCP_SERVERS.filter((s) => (cat === "All" || s.category === cat) && (!t || `${s.name} ${s.blurb} ${s.category}`.toLowerCase().includes(t)));
  }, [q, cat]);

  async function add(body: { name: string; url: string; token?: string; authType: "token" | "oauth" }) {
    setErr(null);
    setBusy(body.url);
    try {
      const r = await api<{ id: string; authorizeUrl: string | null }>("/api/mcp", { body });
      if (r.authorizeUrl) {
        window.location.href = r.authorizeUrl; // the provider's sign-in page; it returns to Settings
        return;
      }
      setTokenFor(null);
      setToken("");
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function pick(s: McpServer) {
    if (s.auth === "token") return setTokenFor(s);
    void add({ name: connectorName(s), url: s.url, authType: s.auth === "oauth" ? "oauth" : "token" });
  }

  function addCustom(e: FormEvent) {
    e.preventDefault();
    void add({ name: custom.name, url: custom.url, token: custom.oauth ? undefined : custom.token || undefined, authType: custom.oauth ? "oauth" : "token" });
  }

  return (
    <Card className="space-y-3">
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${MCP_SERVERS.length} popular servers…`} autoCapitalize="off" />
      <div className="-mx-1 flex gap-1 overflow-x-auto pb-1">
        {["All", ...MCP_CATEGORIES].map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setCat(c)}
            className={`shrink-0 rounded-full px-3 py-1 text-[13px] ${cat === c ? "bg-sky-500 text-white" : "bg-white/5 text-zinc-300"}`}
          >
            {c}
          </button>
        ))}
      </div>
      <ErrorText>{err}</ErrorText>
      <ul className="divide-y divide-white/5">
        {list.map((s) => {
          const isAdded = added.includes(s.url);
          return (
            <li key={s.id} className="space-y-2 py-2">
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 font-medium">
                    {s.name} <Badge tone={AUTH_TONE[s.auth]}>{s.tokenOptional ? "token optional" : AUTH_LABEL[s.auth]}</Badge>
                  </p>
                  <p className="text-[13px] text-zinc-400">{s.blurb}</p>
                </div>
                <Button variant="subtle" className="min-h-9 shrink-0 text-[13px]" disabled={isAdded || busy === s.url} onClick={() => pick(s)}>
                  {isAdded ? "Added" : busy === s.url ? "…" : s.auth === "oauth" ? "Connect" : "Add"}
                </Button>
              </div>
              {tokenFor?.id === s.id && (
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void add({ name: connectorName(s), url: s.url, token: token || undefined, authType: "token" });
                  }}
                >
                  <Input type="password" required={!s.tokenOptional} value={token} onChange={(e) => setToken(e.target.value)} placeholder={s.tokenHelp} autoComplete="off" />
                  <Button type="submit" className="min-h-11 shrink-0">Save</Button>
                </form>
              )}
            </li>
          );
        })}
        {list.length === 0 && <li className="py-3 text-[13px] text-zinc-400">Nothing matches. Add it as a custom server below.</li>}
      </ul>
      <details className="rounded-xl border border-white/10 p-3">
        <summary className="cursor-pointer text-[14px]">Custom server</summary>
        <form className="mt-3 space-y-3" onSubmit={addCustom}>
          <Field label="Name"><Input required value={custom.name} onChange={(e) => setCustom({ ...custom, name: e.target.value })} placeholder="linear" /></Field>
          <Field label="Server URL" hint="Remote MCP server (Streamable HTTP or SSE).">
            <Input type="url" required value={custom.url} onChange={(e) => setCustom({ ...custom, url: e.target.value })} placeholder="https://mcp.example.com/mcp" autoCapitalize="off" />
          </Field>
          <label className="flex items-center gap-2 text-[13px] text-zinc-300">
            <input type="checkbox" checked={custom.oauth} onChange={(e) => setCustom({ ...custom, oauth: e.target.checked })} />
            Sign in with OAuth (the server has a sign-in page)
          </label>
          {!custom.oauth && (
            <Field label="Bearer token (optional)"><Input type="password" value={custom.token} onChange={(e) => setCustom({ ...custom, token: e.target.value })} autoComplete="off" /></Field>
          )}
          <Button type="submit" className="w-full" disabled={!!busy}>{custom.oauth ? "Save and sign in" : "Save connector"}</Button>
        </form>
      </details>
    </Card>
  );
}
