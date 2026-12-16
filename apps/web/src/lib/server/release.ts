import "server-only";

/** The version this server runs (baked into the web image by the image workflow). */
export function currentVersion() {
  const revision = process.env.RELAYDOCK_REVISION;
  return { revision: revision && revision !== "dev" ? revision : null, built: process.env.RELAYDOCK_BUILT || null };
}

export interface Release {
  revision: string | null;
  built: string | null;
  changes: string[];
}

/** "ghcr.io/neofinn" → registry host + namespace; anything odd falls back to the default. */
export function registryParts(value = process.env.RD_REGISTRY): { host: string; namespace: string } {
  const v = (value || "ghcr.io/neofinn").replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const m = /^([a-z0-9.-]+(?::\d+)?)\/([a-z0-9._\/-]+)$/i.exec(v);
  return m ? { host: m[1]!.toLowerCase(), namespace: m[2]!.toLowerCase() } : { host: "ghcr.io", namespace: "neofinn" };
}

const ACCEPT = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");

/** Anonymous pull token from the registry's Bearer challenge (works for ghcr.io and Docker Hub style registries). */
async function token(host: string, repo: string, signal?: AbortSignal): Promise<string | null> {
  const probe = await fetch(`https://${host}/v2/`, { signal });
  const challenge = probe.headers.get("www-authenticate") ?? "";
  const realm = /realm="([^"]+)"/.exec(challenge)?.[1];
  if (!realm) return null;
  const service = /service="([^"]+)"/.exec(challenge)?.[1];
  const url = new URL(realm);
  if (!/^https:$/.test(url.protocol)) return null;
  if (service) url.searchParams.set("service", service);
  url.searchParams.set("scope", `repository:${repo}:pull`);
  const r = await fetch(url, { signal });
  if (r.status === 401 || r.status === 403 || r.status === 404) throw new Error(`${repo} isn't published yet, or isn't public`);
  if (!r.ok) throw new Error(`registry token: HTTP ${r.status}`);
  const j = (await r.json()) as { token?: string; access_token?: string };
  return j.token ?? j.access_token ?? null;
}

let cache: { at: number; key: string; value: Release } | null = null;

/** Newest published web image: its revision, build time and recent changes (from its labels). Cached 5 minutes. */
export async function latestRelease(signal?: AbortSignal, image = "relaydock-web"): Promise<Release> {
  const { host, namespace } = registryParts();
  const tag = (process.env.RD_TAG || "latest").replace(/[^\w.-]/g, "");
  const repo = `${namespace}/${image}`;
  const key = `${host}/${repo}:${tag}`;
  if (cache && cache.key === key && Date.now() - cache.at < 5 * 60_000) return cache.value;

  const t = await token(host, repo, signal);
  const headers: Record<string, string> = { accept: ACCEPT, ...(t ? { authorization: `Bearer ${t}` } : {}) };
  const get = async (path: string) => {
    const r = await fetch(`https://${host}/v2/${repo}/${path}`, { headers, signal });
    if (r.status === 401 || r.status === 403) throw new Error(`${repo} isn't public (make the package public on GitHub)`);
    if (r.status === 404) throw new Error(`${repo}:${tag} isn't published yet`);
    if (!r.ok) throw new Error(`registry: HTTP ${r.status}`);
    return r.json() as Promise<Record<string, unknown>>;
  };
  let manifest = await get(`manifests/${tag}`);
  const list = manifest.manifests as Array<{ digest: string; platform?: { os?: string; architecture?: string } }> | undefined;
  if (list) {
    const pick = list.find((m) => m.platform?.os === "linux" && m.platform?.architecture === "amd64") ?? list[0];
    if (!pick) throw new Error("registry: empty image index");
    manifest = await get(`manifests/${pick.digest}`);
  }
  const configDigest = (manifest.config as { digest?: string } | undefined)?.digest;
  if (!configDigest) throw new Error("registry: no image config");
  const config = (await get(`blobs/${configDigest}`)) as { config?: { Labels?: Record<string, string> }; created?: string };
  const labels = config.config?.Labels ?? {};
  const value = {
    revision: labels["org.opencontainers.image.revision"] ?? null,
    built: labels["org.opencontainers.image.created"] ?? config.created ?? null,
    changes: parseChanges(labels["dev.relaydock.changes"]),
  };
  cache = { at: Date.now(), key, value };
  return value;
}

export function parseChanges(label: string | undefined): string[] {
  if (!label) return [];
  try {
    const v = JSON.parse(label) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 25) : [];
  } catch {
    return [];
  }
}

/** Changes newer than the running revision (the list is newest first, each "abc1234 subject"). */
export function changesSince(changes: string[], revision: string | null): string[] {
  if (!revision) return changes;
  const i = changes.findIndex((c) => c.startsWith(revision.slice(0, 7)));
  return i < 0 ? changes : changes.slice(0, i);
}
