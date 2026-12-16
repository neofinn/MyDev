import { describe, expect, it } from "vitest";
import { htmlToText, readDocs, requestUrl } from "./api-connections";

describe("requestUrl", () => {
  it("joins paths under the base URL", () => {
    expect(requestUrl("https://api.example.com/v1", "/zones/a.com", { page: "2" }).toString()).toBe("https://api.example.com/v1/zones/a.com?page=2");
    expect(requestUrl("https://api.example.com", "users").toString()).toBe("https://api.example.com/users");
  });
  it.each(["https://evil.com/x", "//evil.com/x", "/../../admin", "/../v2/x"])("refuses %s", (p) => {
    expect(() => requestUrl("https://api.example.com/v1", p)).toThrow();
  });
});

describe("readDocs", () => {
  const openapi = JSON.stringify({
    openapi: "3.0.0",
    info: { title: "Demo" },
    paths: {
      "/api/dns/v1/zones/{domain}": { get: { summary: "Get DNS records", responses: { 200: { content: { "application/json": { schema: { $ref: "#/components/schemas/Record" } } } } } } },
      "/api/vps/v1/virtual-machines": { get: { summary: "List VMs" } },
    },
    components: { schemas: { Record: { type: "object", properties: { name: { type: "string" } } } } },
  });
  it("lists endpoints without a query", () => {
    const out = readDocs(openapi);
    expect(out).toContain("GET /api/dns/v1/zones/{domain} — Get DNS records");
    expect(out).toContain("GET /api/vps/v1/virtual-machines — List VMs");
  });
  it("returns matching endpoints with their schemas", () => {
    const out = readDocs(openapi, "dns records");
    expect(out).toContain("/api/dns/v1/zones/{domain}");
    expect(out).not.toContain("virtual-machines");
    expect(out).toContain("#/components/schemas/Record");
  });
  it("searches plain docs by section", () => {
    const md = "# Intro\nWelcome\n\n## Billing\nGET /invoices lists invoices\n\n## Servers\nPOST /servers creates a server";
    expect(readDocs(md, "invoices")).toContain("GET /invoices");
    expect(readDocs(md, "invoices")).not.toContain("POST /servers");
  });
});

describe("htmlToText", () => {
  it("keeps headings and text, drops scripts", () => {
    expect(htmlToText("<html><script>x()</script><h2>Auth</h2><p>Use a &lt;token&gt;</p></html>")).toBe("## Auth\nUse a <token>");
  });
});
