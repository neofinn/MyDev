"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client/api";
import type { UpdateStatus } from "@/lib/app-update";
import { CommandLog } from "./CommandLog";
import { Badge, Button } from "./ui";

type Phase = "idle" | "starting" | "running" | "restarting" | "done" | "failed";

/** "Update app" for one server: shows the installed version against GitHub, runs update.sh, follows it through the restart. */
export function AppUpdate({ gatewayId }: { gatewayId: string }) {
  const [s, setS] = useState<UpdateStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [studio, setStudio] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [showChanges, setShowChanges] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedHead = useRef<string | null>(null);

  const check = useCallback(async () => {
    const st = await api<UpdateStatus>(`/api/gateways/${gatewayId}/update`);
    setS(st);
    setErr(null);
    return st;
  }, [gatewayId]);

  useEffect(() => {
    check()
      .then((st) => st.running && follow())
      .catch((e) => setErr((e as Error).message));
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [check]);

  /** Poll the server's status; while the app restarts the API is down, so keep trying until it answers again. */
  function follow() {
    setPhase("running");
    const tick = async () => {
      try {
        const st = await check();
        if (st.running) {
          setPhase("running");
        } else if (st.lastExit === 0) {
          setPhase("done");
          // New code is live once the server answers with a new version: reload to get the new app.
          if (startedHead.current && st.head && st.head !== startedHead.current) setTimeout(() => window.location.reload(), 1500);
          return;
        } else if (st.lastExit != null) {
          setPhase("failed");
          return;
        }
      } catch {
        setPhase("restarting");
      }
      timer.current = setTimeout(tick, 5000);
    };
    timer.current = setTimeout(tick, 4000);
  }

  async function start() {
    setPhase("starting");
    setErr(null);
    startedHead.current = s?.head ?? null;
    try {
      const r = await api<{ started: boolean; already?: boolean }>(`/api/gateways/${gatewayId}/update`, { body: { studio, mobile } });
      if (!r.started && !r.already) throw new Error("The update didn't start");
      follow();
    } catch (e) {
      setErr((e as Error).message);
      setPhase("idle");
    }
  }

  const hasStudio = s?.profiles.includes("studio");
  const hasMobile = s?.profiles.includes("mobile");
  const busy = phase === "starting" || phase === "running" || phase === "restarting";

  return (
    <div className="space-y-2 border-t border-white/10 pt-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] text-zinc-400">App version</p>
        {busy ? (
          <Badge tone="sky">{phase === "restarting" ? "restarting…" : "updating…"}</Badge>
        ) : phase === "done" ? (
          <Badge tone="green">updated</Badge>
        ) : phase === "failed" || (s?.lastExit != null && s.lastExit !== 0 && phase === "idle") ? (
          <Badge tone="red">last update failed</Badge>
        ) : s ? (
          s.behind > 0 ? <Badge tone="amber">{s.behind} update{s.behind === 1 ? "" : "s"} available</Badge> : <Badge tone="green">up to date</Badge>
        ) : null}
      </div>
      {err && <p className="text-[12px] text-red-300">{err}</p>}
      {!s && !err && <p className="text-[12px] text-zinc-500">Checking the server…</p>}
      {s && !s.found && <p className="text-[12px] text-red-300">RelayDock's folder wasn't found on this server (RD_INSTALL_DIR).</p>}
      {s?.found && (
        <>
          <p className="font-mono text-[12px] text-zinc-500">
            {s.head ?? "dev build"}
            {s.headDate ? ` · ${new Date(s.headDate).toLocaleDateString()}` : ""}
            {s.behind > 0 && s.remote ? ` → ${s.remote}` : ""}
            {s.fetchFailed ? " · couldn't reach GitHub" : ""}
          </p>
          {s.checkError && <p className="text-[12px] text-amber-300">{s.checkError}</p>}
          {s.changes.length > 0 && (
            <button type="button" className="text-[12px] text-sky-400" onClick={() => setShowChanges(!showChanges)}>
              {showChanges ? "Hide" : "What's new"}
            </button>
          )}
          {showChanges && (
            <ul className="space-y-0.5 text-[12px] text-zinc-400">
              {s.changes.map((c) => <li key={c} className="truncate">• {c.replace(/^\w+ /, "")}</li>)}
            </ul>
          )}
          {!busy && (!hasStudio || !hasMobile) && (
            <div className="space-y-1 text-[13px] text-zinc-300">
              {!hasStudio && (
                <label className="flex items-center gap-2"><input type="checkbox" checked={studio} onChange={(e) => setStudio(e.target.checked)} /> Also turn on the Video &amp; marketing studio (~4 GB)</label>
              )}
              {!hasMobile && (
                <label className="flex items-center gap-2"><input type="checkbox" checked={mobile} onChange={(e) => setMobile(e.target.checked)} /> Also turn on Phone apps (~4 GB)</label>
              )}
            </div>
          )}
          {!busy && (
            <Button variant={s.behind > 0 || studio || mobile ? "primary" : "subtle"} className="w-full" onClick={() => void start()}>
              {s.behind > 0 ? "Update app" : studio || mobile ? "Turn on" : "Rebuild & restart"}
            </Button>
          )}
          {busy && (
            <p className="text-[12px] text-zinc-400">
              {phase === "restarting"
                ? "RelayDock is restarting with the new version. This page reconnects by itself."
                : "Pulling the new code and rebuilding. This takes a few minutes (more the first time the studio or phone apps are built). You can leave this page."}
            </p>
          )}
          {s.log && (busy || phase === "done" || phase === "failed" || (s.lastExit != null && s.lastExit !== 0)) && <CommandLog text={s.log} live={busy} className="max-h-56" />}
        </>
      )}
    </div>
  );
}
