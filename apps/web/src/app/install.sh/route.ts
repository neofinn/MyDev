import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * The one-line installer for other servers: `curl -fsSL https://<this app>/install.sh | bash -s -- their.domain`.
 * It pulls the ready-built images, so installing needs no access to the source repository.
 */
export async function GET() {
  for (const file of ["/deploy/hostinger/bootstrap.sh", path.join(process.cwd(), "../../deploy/hostinger/bootstrap.sh")]) {
    try {
      const text = await readFile(file, "utf8");
      return new Response(text, { headers: { "content-type": "text/x-shellscript; charset=utf-8", "cache-control": "public, max-age=300" } });
    } catch {
      // try the next location
    }
  }
  return new Response("installer not found\n", { status: 404 });
}
