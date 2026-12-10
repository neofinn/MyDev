import { BlockList, isIP } from "node:net";
import { lookup } from "node:dns/promises";

const blocked = new BlockList();
for (const [network, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) blocked.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["::ffff:0:0", 96]] as const) blocked.addSubnet(network, prefix, "ipv6");

export async function assertPublicApiUrl(raw: string): Promise<URL> {
  const url = new URL(raw);
  if (!(["https:", "http:"].includes(url.protocol)) || url.username || url.password) throw new Error("Use a credential-free HTTP or HTTPS API URL");
  if (url.protocol === "http:" && process.env.NODE_ENV === "production") throw new Error("Provider API URLs must use HTTPS in production");
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (["localhost", "metadata.google.internal", "host.docker.internal"].includes(hostname.toLowerCase()) || hostname.endsWith(".localhost") || hostname.endsWith(".internal")) throw new Error("This API host is not allowed");
  const addresses = isIP(hostname) ? [{ address: hostname }] : await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => { const version = isIP(address); return !version || blocked.check(address, version === 4 ? "ipv4" : "ipv6"); })) throw new Error("Provider API must resolve to a public IP address");
  return url;
}
