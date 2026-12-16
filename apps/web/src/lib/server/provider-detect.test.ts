import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { balanceFrom, isChatModel, isClaudeModel, pickModel } from "./provider-detect";

describe("provider detection", () => {
  const ids = ["gpt-5.6-sol", "claude-sonnet-5-5[1m]", "claude-opus-4-8[1m]", "claude-opus-5-5[1m]", "claude-opus-5[1m]", "gpt-image-2", "veo-3.1", "text-embedding-3-small"];
  it("picks the newest Claude Opus", () => expect(pickModel(ids)).toBe("claude-opus-5-5[1m]"));
  it("falls back to GPT, then anything chat", () => {
    expect(pickModel(["gpt-5.6-sol", "gpt-6.1-sol", "gpt-image-2"])).toBe("gpt-6.1-sol");
    expect(pickModel(["glm-5.4", "veo-3.1"])).toBe("glm-5.4");
    expect(pickModel(["veo-3.1"])).toBeNull();
  });
  it("sorts models into protocols", () => {
    expect(isClaudeModel("claude-opus-5-5[1m]")).toBe(true);
    expect(isClaudeModel("fable-5.2")).toBe(true);
    expect(isClaudeModel("gpt-6-sol")).toBe(false);
    expect(ids.filter(isChatModel)).toHaveLength(5);
  });
  it("summarises balances of any shape", () => {
    expect(balanceFrom({ data: { remaining_credit: 12.5, used: 3 } })).toBe("data.remaining_credit: 12.5");
    expect(balanceFrom({ ok: true })).toBeNull();
  });
});
