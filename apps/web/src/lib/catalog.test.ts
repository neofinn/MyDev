import { describe, expect, it } from "vitest";
import { LLM_SERVICES, MCP_CATEGORIES, MCP_SERVERS, llmServiceForKey } from "./catalog";

describe("catalog", () => {
  it("has unique ids and https URLs", () => {
    for (const list of [LLM_SERVICES, MCP_SERVERS]) expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
    for (const s of MCP_SERVERS) {
      expect(new URL(s.url).protocol).toBe("https:");
      expect(MCP_CATEGORIES).toContain(s.category);
      if (s.auth === "token") expect(s.tokenHelp).toBeTruthy();
    }
    for (const s of LLM_SERVICES) if (s.baseUrl) expect(new URL(s.baseUrl).protocol).toBe("https:");
  });
  it("keeps ScaleMax first, as the default", () => expect(LLM_SERVICES[0]!.id).toBe("scalemax"));
  it("recognises keys by prefix", () => {
    expect(llmServiceForKey("sk-ant-api03-x")?.id).toBe("anthropic");
    expect(llmServiceForKey("AIzaSyX")?.id).toBe("gemini");
    expect(llmServiceForKey("sk-or-v1-x")?.id).toBe("openrouter");
    expect(llmServiceForKey("gsk_x")?.id).toBe("groq");
    expect(llmServiceForKey("random")).toBeUndefined();
  });
});
