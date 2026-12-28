import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";

const CONFIG_DIRS = new Set([".claude", ".agents", ".codex", ".sandcastle"]);
const CONFIG_FILES = new Set([".mcp.json", ".gitignore", ".ignore", ".rgignore"]);
const INSTRUCTION_FILE = /^(claude|agents)(\..+)?\.md$/;

/** True for paths that steer an agent CLI, or its file search, just by existing. */
export function steersAgents(path: string): boolean {
  return path
    .toLowerCase()
    .split("/")
    .some((name) => CONFIG_DIRS.has(name) || CONFIG_FILES.has(name) || INSTRUCTION_FILE.test(name));
}

export interface TreeEntry {
  /** As git writes it: `100644`, `100755`, `120000` for a symlink. */
  readonly mode: string;
  readonly oid: string;
}

const gitIn = (repoDir: string) => (...args: string[]) =>
  execFileSync("git", args, { cwd: repoDir, maxBuffer: 256 * 1024 * 1024 });

/** Every file of a commit or tree, by path. */
export function treeEntries(repoDir: string, tree: string): Map<string, TreeEntry> {
  const entries = new Map<string, TreeEntry>();
  for (const entry of gitIn(repoDir)("ls-tree", "-r", "-z", tree).toString("utf8").split("\0")) {
    if (entry === "") continue;
    const tab = entry.indexOf("\t");
    const [mode = "", , oid = ""] = entry.slice(0, tab).split(" ");
    entries.set(entry.slice(tab + 1), { mode, oid });
  }
  return entries;
}

/**
 * Writes the files of `tree` that `include` accepts under `outDir`, and
 * returns the other paths. Blobs are written directly rather than with `git
 * archive` or a checkout, which obey the PR's own `.gitattributes`.
 */
function writeFiles(
  repoDir: string,
  tree: string,
  outDir: string,
  include: (path: string, entry: TreeEntry) => boolean,
): string[] {
  const git = gitIn(repoDir);
  const root = resolve(outDir);
  mkdirSync(root, { recursive: true });
  const omitted: string[] = [];
  const links: [target: string, path: string][] = [];
  for (const [path, entry] of treeEntries(repoDir, tree)) {
    const { mode, oid } = entry;
    const target = resolve(root, path);
    const isFile = mode === "100644" || mode === "100755" || mode === "120000";
    if (!isFile || !target.startsWith(root + sep) || !include(path, entry)) {
      omitted.push(path);
      continue;
    }
    mkdirSync(dirname(target), { recursive: true });
    const content = git("cat-file", "blob", oid);
    if (mode === "120000") {
      links.push([content.toString("utf8"), target]);
      continue;
    }
    writeFileSync(target, content);
    if (mode === "100755") chmodSync(target, 0o755);
  }
  // Last, so that no file can be written through one.
  for (const [to, path] of links) symlinkSync(to, path);
  return omitted;
}

/** Whether an agent gets to see a file of the PR. */
export const isShown = (path: string, { mode }: TreeEntry): boolean =>
  (mode === "100644" || mode === "100755") && !steersAgents(path);

/** Writes what an agent may see of a commit, and returns the paths left out. */
export const writeSnapshot = (repoDir: string, sha: string, outDir: string): string[] =>
  writeFiles(repoDir, sha, outDir, isShown);

/** Writes a whole tree, symlinks included. For a container only: don't follow anything in it on the host. */
export const writeFullTree = (repoDir: string, tree: string, outDir: string): string[] =>
  writeFiles(repoDir, tree, outDir, () => true);
