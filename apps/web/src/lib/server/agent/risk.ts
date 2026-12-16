import type { Risk } from "@/lib/events";

const DESTRUCTIVE: Array<[RegExp, string]> = [
  [/\brm\s+(-[a-zA-Z]*[rRf][a-zA-Z]*|--recursive|--force)\b/, "recursive/forced delete"],
  [/\bgit\s+push\b[^\n]*(\s--force\b|\s-f\b|\s--force-with-lease\b|\s--delete\b|\s--mirror\b|\s\+\S)/, "force push / remote delete"],
  [/\bgit\s+reset\s+--hard\b/, "discards local changes"],
  [/\bgit\s+clean\s+-[a-zA-Z]*[fdx]/, "deletes untracked files"],
  [/\bgit\s+(branch\s+-D|checkout\s+--\s|restore\b|stash\s+(drop|clear))/, "discards work"],
  [/\b(mkfs|shred|wipefs)\b|\bdd\s+[^\n]*\bof=/, "disk-level write"],
  [/\b(chmod|chown)\s+-R\b/, "recursive permission change"],
  [/\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/, "pipes remote script to a shell"],
  [/\b(drop\s+(database|table|schema)|truncate\s+table)\b/i, "destroys database data"],
  [/\bkill(all)?\s+-9\b|\bpkill\b/, "kills processes"],
  [/:\(\)\s*\{/, "fork bomb"],
  [/\bfind\b[^\n]*\s-delete\b/, "bulk delete"],
];

const READ_ONLY_COMMANDS = new Set([
  "ls", "cat", "head", "tail", "wc", "pwd", "echo", "grep", "rg", "egrep", "fgrep", "tree", "stat", "file", "du", "df",
  "which", "whoami", "id", "uname", "date", "env", "printenv", "sort", "uniq", "cut", "tr", "less", "diff", "jq",
  "basename", "dirname", "realpath", "readlink", "true", "nl", "column", "md5sum", "sha256sum",
]);
const READ_ONLY_GIT = new Set(["status", "log", "diff", "show", "rev-parse", "ls-files", "blame", "describe", "shortlog", "remote", "branch", "tag", "config"]);
const VERSION_ONLY = /^(node|npm|pnpm|yarn|python3?|pip3?|go|cargo|rustc|java|ruby|deno|bun)\s+(--version|-v|-V|version)$/;

function segmentIsReadOnly(seg: string): boolean {
  const words = seg.trim().split(/\s+/);
  const cmd = words[0] ?? "";
  if (!cmd) return true;
  if (VERSION_ONLY.test(seg.trim())) return true;
  if (cmd === "git") {
    const sub = words.find((w, i) => i > 0 && !w.startsWith("-")) ?? "";
    if (!READ_ONLY_GIT.has(sub)) return false;
    if (sub === "branch" || sub === "tag") return words.slice(2).every((w) => ["-a", "-r", "-v", "-vv", "--list", "-l"].includes(w));
    if (sub === "remote") return words.slice(2).every((w) => w === "-v");
    if (sub === "config") return words.includes("--get") || words.includes("--list") || words.includes("-l");
    return true;
  }
  if (cmd === "find") return !/\s-(exec|execdir|ok|delete|fprint)/.test(seg);
  return READ_ONLY_COMMANDS.has(cmd);
}

/**
 * Classify a shell command. Read-only commands run without approval; everything
 * else needs the user's approval, and destructive patterns are flagged loudly.
 * Conservative by design: anything not provably read-only counts as a write.
 */
export function classifyCommand(command: string): { risk: Risk; reason: string | null } {
  for (const [re, why] of DESTRUCTIVE) if (re.test(command)) return { risk: "destructive", reason: why };
  // Any redirection, substitution or background job means we cannot prove it is read-only.
  if (/[>`]|\$\(|<\(|&\s*$|(^|[^&])&([^&]|$)/.test(command.replace(/2>&1/g, ""))) {
    return { risk: "write", reason: null };
  }
  const segments = command.split(/\|\||&&|;|\||\n/);
  return segments.every(segmentIsReadOnly) ? { risk: "read", reason: null } : { risk: "write", reason: null };
}

const HOST_DESTRUCTIVE: Array<[RegExp, string]> = [
  [/\b(reboot|shutdown|poweroff|halt)\b|\binit\s+[06]\b/, "restarts or powers off the server"],
  [/\bsystemctl\s+(stop|disable|mask|kill|isolate|poweroff|reboot|halt)\b/, "stops or disables a system service"],
  [/\bdocker\s+(rm|rmi|kill)\b|\bdocker\s+(container|image|volume|network|system|builder)\s+(rm|prune|remove)\b|\bdocker\s+(volume|system)\s+prune\b|\bdocker\s+compose\b[^\n]*\bdown\b[^\n]*(-v|--volumes)\b/, "deletes containers, images or volumes"],
  [/\b(apt|apt-get|dpkg|snap)\s+(remove|purge|autoremove)\b|\bdpkg\s+(-r|-P)\b/, "uninstalls packages"],
  [/\bufw\s+(disable|reset)\b|\biptables\s+(-F|--flush|-X)\b|\bnft\s+flush\b/, "turns off or clears the firewall"],
  [/\b(userdel|deluser|passwd|chpasswd|usermod)\b/, "changes user accounts or passwords"],
  [/\brm\b[^\n]*\s\/(etc|var\/lib|boot|usr|opt|root|home)\b/, "deletes system files"],
  [/\b(crontab\s+-r)\b/, "removes scheduled jobs"],
];

const HOST_READ_ONLY = new Set([
  "free", "uptime", "ps", "pgrep", "ss", "netstat", "ip", "lsblk", "lsof", "hostname", "hostnamectl", "who", "w", "last",
  "journalctl", "dmesg", "getent", "dig", "host", "nslookup", "ping", "traceroute", "lscpu", "nproc", "vmstat", "iostat",
  "timedatectl", "ufw", "openssl", "test", "[", "zcat", "zgrep",
]);

function hostSegmentIsReadOnly(seg: string): boolean {
  const s = seg.trim();
  const words = s.split(/\s+/);
  const cmd = words[0] ?? "";
  if (segmentIsReadOnly(s)) return true;
  if (cmd === "sudo") return hostSegmentIsReadOnly(words.slice(1).join(" "));
  if (cmd === "systemctl") return ["status", "is-active", "is-enabled", "is-failed", "list-units", "list-timers", "show", "cat"].includes(words[1] ?? "");
  if (cmd === "ufw") return words[1] === "status";
  if (cmd === "openssl") return ["s_client", "x509", "version"].includes(words[1] ?? "");
  if (cmd === "ip") return !/\b(add|del|delete|set|flush|change|replace)\b/.test(s);
  if (cmd === "docker") {
    const sub = words.slice(1).filter((w) => !w.startsWith("-"));
    const [a, b] = sub;
    if (["ps", "logs", "inspect", "stats", "images", "info", "version", "top", "port", "diff"].includes(a ?? "")) return true;
    if (["container", "image", "volume", "network", "system"].includes(a ?? "")) return ["ls", "list", "inspect", "df", "info"].includes(b ?? "");
    if (a === "compose") return ["ps", "logs", "config", "images", "ls", "top", "version"].includes(b ?? "");
    return false;
  }
  if (cmd === "curl") return !/\s(-X|--request|-d|--data\S*|-F|--form|-T|--upload-file|-o|--output|-O|--remote-name)\b/.test(` ${s}`);
  if (cmd === "journalctl") return !/\s(--vacuum|--rotate|--flush)/.test(s) && !/\s(-f|--follow)\b/.test(s);
  return HOST_READ_ONLY.has(cmd);
}

/**
 * Classify a command for the server itself (root on the VPS). Stricter than in a project container:
 * stopping services, deleting containers/volumes, firewall and account changes are destructive.
 */
export function classifyHostCommand(command: string): { risk: Risk; reason: string | null } {
  for (const [re, why] of HOST_DESTRUCTIVE) if (re.test(command)) return { risk: "destructive", reason: why };
  const base = classifyCommand(command);
  if (base.risk === "destructive") return base;
  if (/[>`]|\$\(|<\(|&\s*$|(^|[^&])&([^&]|$)/.test(command.replace(/2>&1/g, "").replace(/>\s*\/dev\/null/g, ""))) return { risk: "write", reason: null };
  const segments = command.split(/\|\||&&|;|\||\n/);
  return segments.every(hostSegmentIsReadOnly) ? { risk: "read", reason: null } : { risk: "write", reason: null };
}
