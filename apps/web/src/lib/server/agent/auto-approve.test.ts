import { describe, expect, it } from "vitest";
import { autoApproveWrites } from "./auto-approve";
import { classifyCommand } from "./risk";

const tool = (name: string, risk: "read" | "write" | "destructive"): { name: string; classify: (i: unknown) => { risk: "read" | "write" | "destructive"; reason: null; autoApprove: boolean } } => ({
  name,
  classify: () => ({ risk, reason: null, autoApprove: risk === "read" }),
});

describe("autoApproveWrites", () => {
  it("runs file edits and ordinary commands without asking", () => {
    const [write, run] = autoApproveWrites([tool("write_file", "write"), { name: "run_command", classify: (i: unknown) => ({ ...classifyCommand(String(i)), autoApprove: false }) }]);
    expect(write!.classify({}).autoApprove).toBe(true);
    expect(run!.classify("npm install && npm run build").autoApprove).toBe(true);
  });

  it("still asks for destructive commands", () => {
    const [run] = autoApproveWrites([{ name: "run_command", classify: (i: unknown) => ({ ...classifyCommand(String(i)), autoApprove: false }) }]);
    const c = run!.classify("rm -rf /workspace");
    expect(c.risk).toBe("destructive");
    expect(c.autoApprove).toBe(false);
  });

  it("still asks before pushing", () => {
    const [push] = autoApproveWrites([tool("git_push", "write")]);
    expect(push!.classify({}).autoApprove).toBe(false);
  });

  it("keeps reads automatic", () => {
    const [read] = autoApproveWrites([tool("read_file", "read")]);
    expect(read!.classify({}).autoApprove).toBe(true);
  });
});
