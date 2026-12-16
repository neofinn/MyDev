"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/client/api";
import { cx } from "./ui";

interface Provider { id: string; label: string; model: string; isDefault: boolean }

/** Create a chat (optionally in a project) and send its first message. Returns the new chat's id. */
export async function startChat(text: string, opts: { providerConfigId?: string | null; projectId?: string | null }) {
  const { id } = await api<{ id: string }>("/api/threads", { body: { providerConfigId: opts.providerConfigId || null, projectId: opts.projectId ?? null } });
  await api(`/api/threads/${id}/messages`, { body: { text } });
  return id;
}

/**
 * The message box used to start a chat: text, a model picker (defaults to the default provider) and send.
 * `footer` sits under the box (e.g. a project's "work on its own" switch).
 */
export function Composer({
  placeholder,
  onSend,
  footer,
  autoFocus,
}: {
  placeholder: string;
  onSend: (text: string, providerId: string) => Promise<void>;
  footer?: ReactNode;
  autoFocus?: boolean;
}) {
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [providerId, setProviderId] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api<{ providers: Provider[] }>("/api/providers")
      .then((r) => {
        setProviders(r.providers);
        setProviderId((r.providers.find((p) => p.isDefault) ?? r.providers[0])?.id ?? "");
      })
      .catch(() => setProviders([]));
  }, []);

  async function send() {
    const t = text.trim();
    if (!t || busy || !providerId) return;
    setBusy(true);
    setErr(null);
    try {
      await onSend(t, providerId);
      setText("");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (providers?.length === 0)
    return (
      <div className="rounded-3xl border border-white/10 bg-zinc-900 p-4 text-[14px] text-zinc-400">
        Add a model to start chatting. <Link href="/settings" className="text-sky-400">Open Settings</Link>
      </div>
    );

  const current = providers?.find((p) => p.id === providerId);
  return (
    <div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        className="rounded-3xl border border-white/10 bg-zinc-900 px-3 pt-3 pb-2 focus-within:border-white/20"
      >
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(pointer: fine)").matches) {
              e.preventDefault();
              void send();
            }
          }}
          autoFocus={autoFocus}
          rows={2}
          placeholder={placeholder}
          aria-label="Message"
          className="max-h-60 min-h-12 w-full resize-none bg-transparent px-1 text-[16px] leading-snug placeholder:text-zinc-500 focus:outline-none"
          style={{ fieldSizing: "content" } as React.CSSProperties}
        />
        <div className="mt-1 flex items-center gap-2">
          <label className="relative flex min-w-0 items-center gap-1 rounded-full px-2 py-1 text-[13px] text-zinc-400 active:bg-white/5">
            <span className="truncate">{current ? current.model : "Model"}</span>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M6 9l6 6 6-6" /></svg>
            <select
              aria-label="Model"
              value={providerId}
              onChange={(e) => setProviderId(e.target.value)}
              className="absolute inset-0 opacity-0"
            >
              {providers?.map((p) => <option key={p.id} value={p.id}>{p.label} · {p.model}</option>)}
            </select>
          </label>
          <span className="flex-1" />
          <button
            type="submit"
            disabled={!text.trim() || busy || !providerId}
            aria-label="Send"
            className={cx("flex h-9 w-9 items-center justify-center rounded-full transition-colors", text.trim() && !busy ? "bg-sky-500 text-white" : "bg-white/10 text-zinc-500")}
          >
            {busy ? (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
            )}
          </button>
        </div>
      </form>
      {err && <p className="mt-2 rounded-lg bg-red-500/10 px-3 py-2 text-[13px] text-red-300">{err}</p>}
      {footer}
    </div>
  );
}
