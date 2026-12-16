import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { extractCwd, installDir, parseStatus, startScript, statusScript, workspaceRelative, wrapCommand } from "./app-update";

describe("installDir", () => {
  it("defaults and validates", () => {
    expect(installDir("")).toBe("/opt/relaydock");
    expect(installDir("/srv/rd/")).toBe("/srv/rd");
    expect(() => installDir("/opt/x'; rm -rf /")).toThrow();
    expect(() => installDir("relative")).toThrow();
    expect(() => installDir("/opt/../etc")).toThrow();
  });
});

describe("parseStatus", () => {
  it("reads the script's output", () => {
    const s = parseStatus(
      [
        "SOURCE=1", "BRANCH=origin/main", "HEAD=abc1234", "HEADDATE=2026-12-16T18:00:00+00:00", "REMOTE=def5678", "BEHIND=2",
        "LOG=def5678 Video studio", "LOG=bbb0000 Fix x=y", "PROFILES=bundled-proxy,mobile", "RUNNING=0",
        "LOGTIME=1765900000", "TAIL=== RelayDock update started", "TAIL=building", "TAIL=== finished: exit 0",
      ].join("\n"),
    );
    expect(s).toMatchObject({ found: true, source: true, head: "abc1234", remote: "def5678", behind: 2, running: false, lastExit: 0, logTime: 1765900000 });
    expect(s.changes).toEqual(["def5678 Video studio", "bbb0000 Fix x=y"]);
    expect(s.profiles).toEqual(["bundled-proxy", "mobile"]);
    expect(s.log).toContain("building");
  });
  it("handles a missing install and a running update", () => {
    expect(parseStatus("NODIR=1").found).toBe(false);
    const s = parseStatus("RUNNING=1\nTAIL=== finished: exit 1");
    expect(s.running).toBe(true);
    expect(s.lastExit).toBeNull();
  });
});

describe("scripts", () => {
  it("are valid sh", () => {
    for (const script of [statusScript("/opt/relaydock"), startScript("/opt/relaydock", { studio: true, mobile: true })])
      execFileSync("sh", ["-n", "-c", script]);
  });
  it("chains the chosen steps", () => {
    expect(startScript("/opt/relaydock")).toContain("./update.sh; rc=$?");
    expect(startScript("/opt/relaydock", { studio: true })).toContain("./update.sh && ./enable-studio.sh; rc=$?");
  });
});

describe("terminal cwd", () => {
  it("round-trips through a real shell", () => {
    const out = execFileSync("sh", ["-c", wrapCommand("cd /tmp && echo hi")], { encoding: "utf8" });
    expect(extractCwd(out)).toEqual({ text: "hi\n", cwd: "/tmp" });
  });
  it("keeps the exit code", () => {
    let code = 0;
    try {
      execFileSync("sh", ["-c", wrapCommand("false")], { stdio: "pipe" });
    } catch (e) {
      code = (e as { status: number }).status;
    }
    expect(code).toBe(1);
  });
  it("leaves output without a marker alone", () => {
    expect(extractCwd("plain")).toEqual({ text: "plain", cwd: null });
  });
  it("maps workspace paths", () => {
    expect(workspaceRelative("/workspace")).toBe(".");
    expect(workspaceRelative("/workspace/app/src")).toBe("app/src");
    expect(workspaceRelative("/tmp")).toBeNull();
  });
});
