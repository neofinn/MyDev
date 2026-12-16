"use client";
import { useCallback, useEffect, useState } from "react";
import { api, timeAgo } from "@/lib/client/api";
import { Badge, Button, Card, Input } from "./ui";

interface Member { id: string; email: string; createdAt: string; projects: number }
interface Invite { id: string; note: string | null; expiresAt: string; usedAt: string | null; usedBy: string | null }
interface Limits { projects: number; cpus: number; memoryMb: number }

/** Owner only: invite people to use this mydev (projects on this server, never server access) and remove them. */
export function People() {
  const [members, setMembers] = useState<Member[]>([]);
  const [limits, setLimits] = useState<Limits | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [note, setNote] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const m = await api<{ members: Member[]; limits: Limits }>("/api/members");
      setMembers(m.members);
      setLimits(m.limits);
      setInvites((await api<{ invites: Invite[] }>("/api/invites")).invites);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);
  useEffect(() => void load(), [load]);

  async function invite() {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ url: string }>("/api/invites", { body: { note: note || undefined, days: 7 } });
      setLink(r.url);
      setCopied(false);
      setNote("");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function share() {
    if (!link) return;
    try {
      if (navigator.share) await navigator.share({ title: "Join me on mydev", url: link });
      else {
        await navigator.clipboard.writeText(link);
        setCopied(true);
      }
    } catch {
      // share sheet closed
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ failed: string[] }>(`/api/members/${id}`, { method: "DELETE" });
      if (r.failed.length) setErr(`Removed, but couldn't delete these environments: ${r.failed.join(", ")}`);
      setConfirm(null);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const pending = invites.filter((i) => !i.usedAt && new Date(i.expiresAt) > new Date());
  return (
    <div className="space-y-2">
      <Card className="space-y-2">
        <p className="text-[13px] text-zinc-400">
          Invited people get their own account and can create {limits ? `up to ${limits.projects} project${limits.projects === 1 ? "" : "s"} (${limits.cpus} CPU, ${limits.memoryMb} MB each)` : "projects"} on
          this server. They never see your projects or keys, and never get server access, the technician or updates.
        </p>
        <div className="flex gap-2">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Who is it for? (optional)" />
          <Button className="shrink-0" disabled={busy} onClick={() => void invite()}>Invite</Button>
        </div>
        {link && (
          <div className="space-y-2 rounded-xl bg-sky-500/10 p-3">
            <p className="text-[12px] text-zinc-300">Send this link. It works once, for 7 days:</p>
            <p className="break-all font-mono text-[12px] text-sky-300">{link}</p>
            <Button variant="subtle" className="w-full" onClick={() => void share()}>{copied ? "Copied" : "Share link"}</Button>
          </div>
        )}
        {err && <p className="text-[12px] text-red-300">{err}</p>}
      </Card>
      {members.map((m) => (
        <Card key={m.id} className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate">{m.email}</p>
              <p className="text-[12px] text-zinc-500">joined {timeAgo(m.createdAt)} · {m.projects} project{m.projects === 1 ? "" : "s"}</p>
            </div>
            {confirm === m.id ? (
              <div className="flex shrink-0 gap-1.5">
                <Button variant="danger" className="min-h-9 text-[13px]" disabled={busy} onClick={() => void remove(m.id)}>Remove</Button>
                <Button variant="subtle" className="min-h-9 text-[13px]" onClick={() => setConfirm(null)}>Keep</Button>
              </div>
            ) : (
              <Button variant="subtle" className="min-h-9 shrink-0 text-[13px] text-red-300" onClick={() => setConfirm(m.id)}>Remove</Button>
            )}
          </div>
          {confirm === m.id && <p className="text-[12px] text-amber-300">Deletes their account, projects and environments on this server.</p>}
        </Card>
      ))}
      {pending.map((i) => (
        <Card key={i.id} className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-[14px]">{i.note || "Invite link"} <Badge tone="amber">pending</Badge></p>
            <p className="text-[12px] text-zinc-500">expires {new Date(i.expiresAt).toLocaleDateString()}</p>
          </div>
          <Button variant="subtle" className="min-h-9 shrink-0 text-[13px]" onClick={() => void api(`/api/invites/${i.id}`, { method: "DELETE" }).then(load)}>Revoke</Button>
        </Card>
      ))}
    </div>
  );
}
