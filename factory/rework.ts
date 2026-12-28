import { execFileSync } from "node:child_process";
import { constants, lstatSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { proposedDescription } from "./description.ts";
import type { GateResult } from "./gate.ts";
import { isText } from "./review.ts";
import { isShown, steersAgents, treeEntries } from "./snapshot.ts";
import { protectedPaths } from "./workspace.ts";

/** In the workspace: a copy of the PR's description, which the agent may edit. */
export const DESCRIPTION_FILE = "description.md";

/** What the agent returns once its edits are made. */
export interface Fix {
  readonly summary: string;
  /** Files to delete, which it has no tool for. */
  readonly deleted: readonly string[];
}

/** Checks the agent's JSON, throwing on anything that is not a `Fix`. */
export function parseFix(value: unknown): Fix {
  const { summary, deleted } = (value ?? {}) as Record<string, unknown>;
  if (!isText(summary)) throw new Error("summary must be text");
  if (!Array.isArray(deleted) || !deleted.every((path) => typeof path === "string")) {
    throw new Error("deleted must be a list of paths");
  }
  return { summary, deleted };
}

export type ReworkResult = { readonly summary: string } & (
  /** `description` is the agent's new description, or null if the old one still holds. */
  | { readonly outcome: "ready"; readonly commit: string; readonly description: string | null }
  | { readonly outcome: "gate-failed"; readonly gateOutput: string }
  | { readonly outcome: "unchanged" }
  /** The agent changed files it may not change. */
  | { readonly outcome: "refused"; readonly paths: readonly string[] }
);

export interface Rework {
  /** The trusted checkout, which also holds the PR's commits. */
  readonly repoDir: string;
  /** What the agent sees. Only its edits to `pr/` and `DESCRIPTION_FILE` are used. */
  readonly workspaceDir: string;
  readonly headSha: string;
  /** The PR's description when the run started. */
  readonly description: string;
  /** The commit message. Never the agent's words: `[skip ci]` in it would skip CI. */
  readonly message: string;
  /** How often the agent may try to get past the gate. */
  readonly tries: number;
  /** Must not end up in the commit. */
  readonly secrets: readonly string[];
  readonly runAgent: () => Promise<Fix>;
  /** Judges a git tree in `repoDir`. */
  readonly runGate: (tree: string) => Promise<GateResult>;
}

/** Lets the agent fix the PR until the gate passes, and commits its edits without pushing them. */
export async function rework(options: Rework): Promise<ReworkResult> {
  const { repoDir, workspaceDir, headSha } = options;
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repoDir, encoding: "utf8" }).trim();
  for (let left = options.tries; ; left--) {
    const { summary, deleted } = await options.runAgent();
    const tree = writeEditedTree(repoDir, headSha, join(workspaceDir, "pr"), deleted, options.secrets);
    const changed = git("diff", "--name-only", "-z", "--no-renames", headSha, tree).split("\0").filter(Boolean);
    if (changed.length === 0) return { outcome: "unchanged", summary };
    const refused = changed.filter((path) => steersAgents(path) || protectedPaths([path]).length > 0);
    if (refused.length > 0) return { outcome: "refused", summary, paths: refused };

    const gate = await options.runGate(tree);
    if (gate.passed) {
      const description = editedDescription(options);
      const author = ["-c", "user.name=github-actions[bot]"];
      const email = ["-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com"];
      const commit = git(...author, ...email, "commit-tree", tree, "-p", headSha, "-m", options.message);
      return { outcome: "ready", summary, commit, description };
    }
    if (left <= 1) return { outcome: "gate-failed", summary, gateOutput: gate.output };
    writeFileSync(join(workspaceDir, "gate-output.txt"), gate.output);
  }
}

function editedDescription({ workspaceDir, description, secrets }: Rework): string | null {
  // Never through a link, which could lead out of the workspace.
  const flag = constants.O_RDONLY | constants.O_NOFOLLOW;
  const edited = readFileSync(join(workspaceDir, DESCRIPTION_FILE), { encoding: "utf8", flag });
  const proposed = proposedDescription(description, edited);
  if (secrets.some((secret) => proposed?.includes(secret))) {
    throw new Error("The agent's description contains its credential, so its work was not kept");
  }
  return proposed;
}

/** Every file under `dir`, as paths relative to it. Anything but files and directories is an error. */
function listFiles(dir: string, prefix = ""): string[] {
  return readdirSync(join(dir, prefix)).flatMap((name) => {
    const path = prefix + name;
    const stat = lstatSync(join(dir, path));
    if (stat.isDirectory()) return listFiles(dir, `${path}/`);
    if (!stat.isFile()) throw new Error(`The edited files contain something that is not a file: ${path}`);
    return [path];
  });
}

/**
 * The PR's tree with the agent's edits applied. It is built from git objects in
 * an index of its own, so no checkout, attribute, filter, hook or git config
 * of the PR's has a say in it.
 */
function writeEditedTree(
  repoDir: string,
  headSha: string,
  prDir: string,
  deleted: readonly string[],
  secrets: readonly string[],
): string {
  const indexFile = join(prDir, "..", "..", "rework-index");
  rmSync(indexFile, { force: true });
  const git = (args: string[], input?: string | Buffer) =>
    execFileSync("git", args, { cwd: repoDir, input, encoding: "utf8", env: { ...process.env, GIT_INDEX_FILE: indexFile } });

  // Listed first: it fails on a symlink, which a deletion could follow.
  const files = new Set(listFiles(prDir));
  for (const path of deleted) if (files.delete(path)) rmSync(join(prDir, path));

  const before = treeEntries(repoDir, headSha);
  const removals: string[] = [];
  const updates: string[] = [];
  for (const [path, entry] of before) {
    if (isShown(path, entry) && !files.has(path)) removals.push(`0 ${"0".repeat(40)}\t${path}\0`);
  }
  for (const path of files) {
    const content = readFileSync(join(prDir, path));
    const oid = git(["hash-object", "-w", "--no-filters", "--stdin"], content).trim();
    const old = before.get(path);
    if (old?.oid === oid) continue;
    if (secrets.some((secret) => content.includes(secret))) {
      throw new Error("The agent's edits contain its credential, so they were not kept");
    }
    updates.push(`${old?.mode === "100755" ? old.mode : "100644"} ${oid}\t${path}\0`);
  }
  git(["read-tree", headSha]);
  // Removals first: a new file may need the name of a removed directory.
  git(["update-index", "-z", "--index-info"], [...removals, ...updates].join(""));
  return git(["write-tree"]).trim();
}
