/**
 * Updating RelayDock on its own server, and the terminal's cwd tracking. Pure helpers (no server imports):
 * the scripts run on the host through the gateway's host exec, and their output is parsed here.
 */

export const UPDATE_LOG = "/var/log/relaydock-update.log";
export const UPDATE_UNIT = "relaydock-update";

export function installDir(value = process.env.RD_INSTALL_DIR): string {
  const dir = (value || "/opt/relaydock").replace(/\/+$/, "");
  if (!/^\/[\w./-]+$/.test(dir) || dir.split("/").includes("..")) throw new Error(`Bad RD_INSTALL_DIR: ${value}`);
  return dir;
}

/** Prints KEY=value lines about the install: versions, pending commits, enabled extras, and the last update's log. */
export function statusScript(dir: string): string {
  return [
    `cd '${dir}/deploy/hostinger' 2>/dev/null || { echo NODIR=1; exit 0; }`,
    "echo \"PROFILES=$(grep '^COMPOSE_PROFILES=' .env 2>/dev/null | tail -n 1 | cut -d= -f2-)\"",
    // Built from a checkout of the repository (RD_BUILD_FROM_SOURCE=1): versions come from git.
    "if grep -q '^RD_BUILD_FROM_SOURCE=1' .env 2>/dev/null && [ -d ../../.git ]; then",
    "  echo SOURCE=1; cd ../..",
    "  git fetch -q origin 2>/dev/null || echo FETCHFAIL=1",
    '  U=$(git rev-parse --abbrev-ref --symbolic-full-name "@{u}" 2>/dev/null || echo origin/main)',
    '  echo "BRANCH=$U"',
    '  echo "HEAD=$(git rev-parse --short HEAD)"',
    '  echo "HEADDATE=$(git log -1 --format=%cI HEAD)"',
    '  echo "REMOTE=$(git rev-parse --short "$U")"',
    '  echo "BEHIND=$(git rev-list --count HEAD.."$U")"',
    "  git log --format='LOG=%h %s' HEAD..\"$U\" | head -n 15",
    "fi",
    "R=0",
    `if command -v systemctl >/dev/null 2>&1 && systemctl is-active -q ${UPDATE_UNIT} 2>/dev/null; then R=1; fi`,
    `if docker ps -q --filter name=^${UPDATE_UNIT}$ 2>/dev/null | grep -q .; then R=1; fi`,
    'echo "RUNNING=$R"',
    `if [ -f ${UPDATE_LOG} ]; then echo "LOGTIME=$(date -r ${UPDATE_LOG} +%s)"; tail -n 40 ${UPDATE_LOG} | sed 's/^/TAIL=/'; fi`,
  ].join("\n");
}

export interface UpdateStatus {
  found: boolean;
  /** Built from a git checkout (RD_BUILD_FROM_SOURCE=1) rather than pulled images. */
  source: boolean;
  /** Set when the latest version couldn't be looked up. */
  checkError?: string;
  fetchFailed: boolean;
  branch: string | null;
  head: string | null;
  headDate: string | null;
  remote: string | null;
  behind: number;
  changes: string[];
  profiles: string[];
  running: boolean;
  log: string | null;
  logTime: number | null;
  /** Exit code of the last finished update, from its log; null while running or when there is no log. */
  lastExit: number | null;
}

export function parseStatus(out: string): UpdateStatus {
  const s: UpdateStatus = {
    found: true, source: false, fetchFailed: false, branch: null, head: null, headDate: null, remote: null, behind: 0,
    changes: [], profiles: [], running: false, log: null, logTime: null, lastExit: null,
  };
  const tail: string[] = [];
  for (const line of out.split("\n")) {
    const i = line.indexOf("=");
    if (i < 1) continue;
    const k = line.slice(0, i);
    const v = line.slice(i + 1);
    if (k === "NODIR") s.found = false;
    else if (k === "SOURCE") s.source = v === "1";
    else if (k === "FETCHFAIL") s.fetchFailed = true;
    else if (k === "BRANCH") s.branch = v || null;
    else if (k === "HEAD") s.head = v || null;
    else if (k === "HEADDATE") s.headDate = v || null;
    else if (k === "REMOTE") s.remote = v || null;
    else if (k === "BEHIND") s.behind = Number.parseInt(v, 10) || 0;
    else if (k === "LOG") s.changes.push(v);
    else if (k === "PROFILES") s.profiles = v.split(",").map((p) => p.trim()).filter(Boolean);
    else if (k === "RUNNING") s.running = v === "1";
    else if (k === "LOGTIME") s.logTime = Number.parseInt(v, 10) || null;
    else if (k === "TAIL") tail.push(v);
  }
  if (tail.length) {
    s.log = tail.join("\n");
    const m = /== finished: exit (\d+)/.exec(s.log);
    if (m && !s.running) s.lastExit = Number(m[1]);
  }
  return s;
}

export interface UpdateOptions {
  studio?: boolean;
  mobile?: boolean;
}

/**
 * Starts the update in the background so it outlives this request: the update rebuilds and restarts the web app and
 * the gateway that runs this very command. A transient systemd unit where there is systemd, otherwise a detached
 * helper container. Prints STARTED, or ALREADY when an update is still running.
 */
export function startScript(dir: string, opts: UpdateOptions = {}): string {
  const steps = ["./update.sh", opts.studio && "./enable-studio.sh", opts.mobile && "./enable-mobile.sh"].filter(Boolean).join(" && ");
  const job = `cd ${dir}/deploy/hostinger && { echo "== RelayDock update started $(date -u)"; ${steps}; rc=$?; echo "== finished: exit $rc"; } > ${UPDATE_LOG} 2>&1`;
  return [
    `[ -d '${dir}/deploy/hostinger' ] || { echo NODIR; exit 0; }`,
    `JOB='${job}'`,
    "if command -v systemd-run >/dev/null 2>&1 && [ -d /run/systemd/system ]; then",
    `  if systemctl is-active -q ${UPDATE_UNIT}; then echo ALREADY; exit 0; fi`,
    `  systemd-run --unit=${UPDATE_UNIT} --collect --quiet /bin/sh -c "$JOB" && echo STARTED`,
    "else",
    `  if docker ps -q --filter name=^${UPDATE_UNIT}$ | grep -q .; then echo ALREADY; exit 0; fi`,
    `  docker run -d --rm --name ${UPDATE_UNIT} --privileged --pid=host --net=host -v /:/host relaydock/env-gateway:latest chroot /host /bin/sh -c "$JOB" >/dev/null && echo STARTED`,
    "fi",
  ].join("\n");
}

// ---- terminal: keep the working directory between commands --------------------------------------------------

const CWD_MARK = "\u001eRDCWD:";

/** Runs the command, then prints a marker with the directory it ended in; the exit code is kept. */
export function wrapCommand(command: string): string {
  return `${command}\n__rd=$?; printf '\\n${CWD_MARK}%s\\n' "$(pwd)"; exit $__rd`;
}

/** Splits the cwd marker off the output. */
export function extractCwd(text: string): { text: string; cwd: string | null } {
  const i = text.lastIndexOf(CWD_MARK);
  if (i < 0) return { text, cwd: null };
  const end = text.indexOf("\n", i);
  const cwd = text.slice(i + CWD_MARK.length, end < 0 ? undefined : end).trim() || null;
  const before = text.slice(0, i).replace(/\n$/, "");
  return { text: before + (end < 0 ? "" : text.slice(end + 1)), cwd };
}

/** Project environments take a cwd relative to /workspace; null when the directory is outside it. */
export function workspaceRelative(abs: string): string | null {
  if (abs === "/workspace") return ".";
  return abs.startsWith("/workspace/") ? abs.slice("/workspace/".length) : null;
}
