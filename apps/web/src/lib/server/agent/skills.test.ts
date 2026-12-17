import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isStudioImage, skillCommand, skillPath } from "./skills";

describe("isStudioImage", () => {
  it("matches the studio image only", () => {
    expect(isStudioImage("relaydock/workspace-studio:latest")).toBe(true);
    expect(isStudioImage("workspace-studio")).toBe(true);
    expect(isStudioImage("relaydock/workspace:latest")).toBe(false);
    expect(isStudioImage("relaydock/workspace-studio-evil:latest")).toBe(false);
    expect(isStudioImage(null)).toBe(false);
  });
});

describe("skillPath", () => {
  it("gives the index, a skill, or a file in it", () => {
    expect(skillPath()).toBe("/opt/skills/INDEX.md");
    expect(skillPath("hyperframes")).toBe("/opt/skills/hyperframes/SKILL.md");
    expect(skillPath("reanimate", "references/capture.md")).toBe("/opt/skills/reanimate/references/capture.md");
    expect(skillPath("reanimate", "./references/a b.md")).toBe("/opt/skills/reanimate/references/a b.md");
  });
  it.each([
    ["../etc", undefined],
    ["a/b", undefined],
    ["x'; rm -rf /", undefined],
    ["hyperframes", "../../etc/passwd.md"],
    ["hyperframes", "scripts/run.sh"],
    ["hyperframes", "refs/x'$(id).md"],
    ["hyperframes", "refs//x.md"],
  ])("refuses %s %s", (name, file) => {
    expect(() => skillPath(name, file)).toThrow();
  });
});

describe("skillCommand", () => {
  // Runs the command against a fake root where /opt/skills and /opt/server-skills are folders in a temp dir.
  const root = mkdtempSync(join(tmpdir(), "skills-"));
  const put = (p: string, text: string) => {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), text);
  };
  put("opt/skills/INDEX.md", "image index");
  put("opt/skills/pdf/SKILL.md", "image pdf");
  put("opt/server-skills/INDEX.md", "server index");
  put("opt/server-skills/pdf/SKILL.md", "server pdf");
  put("opt/server-skills/video-editor/SKILL.md", "server video");
  put("opt/server-skills/video-editor/references/cuts.md", "cuts");
  const run = (cmd: string) => {
    try {
      return execFileSync("sh", ["-c", cmd.replaceAll("/opt/", `${root}/opt/`)], { encoding: "utf8" }).replaceAll(`${root}/opt/`, "/opt/");
    } catch {
      return null;
    }
  };
  it("lists both indexes", () => expect(run(skillCommand())).toBe("image index\nserver index"));
  it("prefers the image's copy of a skill", () => expect(run(skillCommand("pdf"))).toBe("folder: /opt/skills/pdf\nimage pdf"));
  it("finds a server skill and its files", () => {
    expect(run(skillCommand("video-editor"))).toBe("folder: /opt/server-skills/video-editor\nserver video");
    expect(run(skillCommand("video-editor", "references/cuts.md"))).toBe("folder: /opt/server-skills/video-editor\ncuts");
  });
  it("fails for a missing skill", () => expect(run(skillCommand("nope"))).toBeNull());
});
