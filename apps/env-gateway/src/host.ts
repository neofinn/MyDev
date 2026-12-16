import type Docker from "dockerode";
import { PassThrough } from "node:stream";
import type { ExecFrame, HostExecRequest } from "@relaydock/shared";
import type { GatewayConfig } from "./config.js";
import { HttpError } from "./docker.js";

export const HOST_EXEC_LABEL = "dev.relaydock.hostexec";

/** Runs inside the helper: enter the host's namespaces, or chroot into its filesystem when that isn't allowed. */
const HOST_SHELL = [
  'if nsenter -t 1 -m -u -i -n -p -- true 2>/dev/null; then',
  '  exec nsenter -t 1 -m -u -i -n -p --wd="$RD_CWD" -- /bin/sh -c "$RD_CMD"',
  "else",
  '  exec chroot /host /bin/sh -c \'cd "$RD_CWD" 2>/dev/null || cd /; eval "$RD_CMD"\'',
  "fi",
].join("\n");

/**
 * Run a command on the host itself (root, host namespaces) for the server technician.
 *
 * The gateway already holds the Docker socket, which is root-equivalent on the host; this turns that into an
 * explicit, signed, opt-in API (RD_HOST_EXEC=1) instead of a hidden capability. Each call starts a short-lived
 * privileged helper container in the host's PID namespace and uses nsenter to join PID 1's mount, UTS, IPC,
 * network and PID namespaces, so the command sees the real host: its files, systemd, Docker, network.
 * Where PID 1's namespaces can't be opened (some nested/sandboxed Docker hosts), it falls back to chroot into the
 * host's root filesystem (bind-mounted at /host) with the host's network and PID namespaces.
 * The helper is removed when the command ends, times out or the caller disconnects.
 */
export async function* hostExec(
  docker: Docker,
  cfg: GatewayConfig,
  req: HostExecRequest,
  signal?: AbortSignal,
): AsyncGenerator<ExecFrame> {
  if (!cfg.hostExec) throw new HttpError(403, "Host commands are disabled on this gateway (set RD_HOST_EXEC=1)");
  const timeoutSec = req.timeoutSec ?? 300;
  const started = Date.now();
  const container = await docker.createContainer({
    Image: cfg.hostExecImage,
    Entrypoint: [],
    Cmd: ["/bin/sh", "-c", HOST_SHELL],
    Env: [
      "HOME=/root",
      "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
      "LANG=C.UTF-8",
      `RD_CMD=${req.command}`,
      `RD_CWD=${req.cwd ?? "/root"}`,
    ],
    Labels: { [HOST_EXEC_LABEL]: "1" },
    AttachStdout: true,
    AttachStderr: true,
    Tty: false,
    HostConfig: { Privileged: true, PidMode: "host", NetworkMode: "host", Binds: ["/:/host"], AutoRemove: false },
  });

  const queue: ExecFrame[] = [];
  let wake: (() => void) | null = null;
  let ended = false;
  let bytes = 0;
  let capped = false;
  let timedOut = false;
  const push = (f: ExecFrame) => {
    queue.push(f);
    wake?.();
  };
  const sink = (type: "stdout" | "stderr") => {
    const pt = new PassThrough();
    pt.on("data", (chunk: Buffer) => {
      if (capped) return;
      bytes += chunk.length;
      if (bytes > cfg.maxExecOutputBytes) {
        capped = true;
        push({ type: "stderr", data: `\n[relaydock] output truncated at ${cfg.maxExecOutputBytes} bytes\n` });
        return;
      }
      push({ type, data: chunk.toString("utf8") });
    });
    return pt;
  };
  const kill = () => container.kill().catch(() => {});
  const timer = setTimeout(() => {
    timedOut = true;
    void kill();
  }, timeoutSec * 1000);
  signal?.addEventListener("abort", kill);

  try {
    const stream = await container.attach({ stream: true, stdout: true, stderr: true });
    docker.modem.demuxStream(stream, sink("stdout"), sink("stderr"));
    const done = new Promise<void>((resolve) => {
      stream.on("end", resolve);
      stream.on("close", resolve);
      stream.on("error", (e: Error) => {
        push({ type: "error", message: e.message });
        resolve();
      });
    });
    await container.start();
    const waited = container.wait().then((r: { StatusCode?: number }) => r.StatusCode ?? null).catch(() => null);
    void Promise.all([done, waited]).then(() => {
      ended = true;
      wake?.();
    });
    while (true) {
      while (queue.length) yield queue.shift()!;
      if (ended) break;
      await new Promise<void>((r) => (wake = r));
      wake = null;
    }
    while (queue.length) yield queue.shift()!;
    const code = await waited;
    yield { type: "exit", code, timedOut, durationMs: Date.now() - started };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", kill);
    await container.remove({ force: true }).catch(() => {});
  }
}
