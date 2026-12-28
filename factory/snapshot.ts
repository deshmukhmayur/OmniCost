import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";

const CONFIG_DIRS = new Set([".claude", ".agents", ".codex", ".sandcastle"]);
const CONFIG_FILES = new Set([".mcp.json", ".gitignore", ".ignore", ".rgignore"]);
const INSTRUCTION_FILE = /^(claude|agents)(\..+)?\.md$/;

/** True for paths that steer an agent CLI, or its file search, just by existing. */
function steersAgents(path: string): boolean {
  return path
    .toLowerCase()
    .split("/")
    .some((name) => CONFIG_DIRS.has(name) || CONFIG_FILES.has(name) || INSTRUCTION_FILE.test(name));
}

/**
 * Writes the files of `sha` under `outDir` for an agent to read, and returns
 * the paths left out. Blobs are written directly rather than with `git
 * archive` or a checkout, which obey the PR's own `.gitattributes`.
 */
export function writeSnapshot(repoDir: string, sha: string, outDir: string): string[] {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: repoDir, maxBuffer: 256 * 1024 * 1024 });
  const root = resolve(outDir);
  mkdirSync(root, { recursive: true });
  const omitted: string[] = [];
  for (const entry of git("ls-tree", "-r", "-z", sha).toString("utf8").split("\0")) {
    if (entry === "") continue;
    const tab = entry.indexOf("\t");
    const [mode, , oid] = entry.slice(0, tab).split(" ");
    const path = entry.slice(tab + 1);
    const target = resolve(root, path);
    const isRegularFile = mode === "100644" || mode === "100755";
    if (!isRegularFile || !oid || steersAgents(path) || !target.startsWith(root + sep)) {
      omitted.push(path);
      continue;
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, git("cat-file", "blob", oid));
  }
  return omitted;
}
