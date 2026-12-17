/**
 * Studio image detection, and safe paths for skills: baked into the image under /opt/skills, or installed on the
 * server by the technician and mounted (or copied) into environments under /opt/server-skills.
 */

export function isStudioImage(image: string | null | undefined): boolean {
  return !!image && /(^|\/)workspace-studio(:|$)/.test(image);
}

/** Paths inside /opt/skills the use_skill tool may read: a skill name, then an optional file inside it. */
export function skillPath(name?: string, file?: string): string {
  if (!name) return "/opt/skills/INDEX.md";
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(name)) throw new Error(`Bad skill name: ${name}`);
  const rel = (file ?? "SKILL.md").replace(/^\.?\/+/, "");
  if (!rel || rel.split("/").some((p) => p === ".." || p === "") || !/^[\w./ -]+$/.test(rel) || !/\.(md|txt|json|ya?ml)$/i.test(rel))
    throw new Error(`Bad file path: ${file}`);
  return `/opt/skills/${name}/${rel}`;
}

/** Where the server technician's skills appear in an environment (see the gateway's SERVER_SKILLS_PATH). */
export const SERVER_SKILLS = "/opt/server-skills";

/**
 * The shell command use_skill runs: the index of both skill folders, or the file from whichever folder has the skill
 * (the image's first). Its first output line is "folder: <skill folder>" when a skill was found. Names and files are
 * checked by skillPath, so they can't break out of the quotes.
 */
export function skillCommand(name?: string, file?: string): string {
  const imagePath = skillPath(name, file);
  if (!name)
    return `found=; for f in ${imagePath} ${SERVER_SKILLS}/INDEX.md; do if [ -f "$f" ]; then [ -n "$found" ] && echo; cat "$f"; found=1; fi; done; [ -n "$found" ]`;
  const rel = imagePath.slice("/opt/skills/".length);
  return `for d in /opt/skills ${SERVER_SKILLS}; do if [ -f "$d/${rel}" ]; then echo "folder: $d/${name}"; cat "$d/${rel}"; exit 0; fi; done; exit 1`;
}
