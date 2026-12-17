import type { Risk } from "@/lib/events";

interface Classified {
  name: string;
  classify: (input: unknown) => { risk: Risk; reason: string | null; autoApprove: boolean };
}

/**
 * "Work on its own" projects: writes inside the isolated environment (file edits, ordinary commands, clones) run
 * without asking. Destructive commands and anything that leaves the environment (git push) still wait for approval.
 */
const ALWAYS_ASK = new Set(["git_push"]);
export function autoApproveWrites<T extends Classified>(tools: T[]): T[] {
  return tools.map((t) =>
    ALWAYS_ASK.has(t.name)
      ? t
      : {
          ...t,
          classify: (input: unknown) => {
            const c = t.classify(input);
            return { ...c, autoApprove: c.autoApprove || c.risk === "write" };
          },
        },
  );
}
