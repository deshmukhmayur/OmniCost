import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeSnapshot } from "./snapshot.ts";

export interface Issue {
  readonly number: number;
  readonly title: string;
  readonly body: string;
}

export interface ReviewMaterial {
  readonly title: string;
  readonly body: string;
  readonly issues: readonly Issue[];
  readonly baseSha: string;
  readonly headSha: string;
}

/** The issues a PR description links with a closing keyword or `Refs`. */
export function issueNumbers(body: string): number[] {
  const links = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs):?((?:(?:,|\s|and)*#\d+)+)/gi;
  return [...body.matchAll(links)].flatMap(([, list = ""]) =>
    [...list.matchAll(/#(\d+)/g)].map(([, number]) => Number(number)),
  );
}

const JUDGING_FILES = new Set(["agents.md", "claude.md", "intent.md", "glossary.md", "scripts/gate.sh"]);

/**
 * The files among `paths` that set the factory's limits or shape how it judges
 * code. Rework may not change them, and a review asks a human to read them.
 */
export const protectedPaths = (paths: readonly string[]): string[] =>
  paths.filter((path) => {
    const name = path.toLowerCase();
    return name.startsWith(".github/") || name.startsWith("factory/") || JUDGING_FILES.has(name);
  });

/**
 * Lays out what the agent reads. Everything from the PR goes in as files, so
 * none of it reaches the prompt, and nothing at the top level is named by it.
 * Returns the paths the PR changes.
 */
export function writeWorkspace(repoDir: string, dir: string, material: ReviewMaterial): string[] {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const { title, body, issues, baseSha, headSha } = material;

  mkdirSync(join(dir, "issues"), { recursive: true });
  writeFileSync(join(dir, "pr.md"), `# ${title}\n\n${body}\n`);
  for (const issue of issues) {
    writeFileSync(join(dir, "issues", `${issue.number}.md`), `# ${issue.title}\n\n${issue.body}\n`);
  }

  const mergeBase = git(repoDir, "merge-base", baseSha, headSha).trim();
  // Show every changed line: without these, a NUL byte or a rename hides content.
  const inFull = ["--text", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color"];
  const diff = git(repoDir, "diff", ...inFull, mergeBase, headSha);
  writeFileSync(join(dir, "changes.diff"), diff);
  const omitted = writeSnapshot(repoDir, headSha, join(dir, "pr"));
  writeFileSync(join(dir, "omitted.txt"), omitted.map((path) => `${path}\n`).join(""));

  // Sandcastle only runs in a git repository with a commit.
  git(dir, "init", "--quiet");
  git(
    dir,
    ...["-c", "user.name=factory", "-c", "user.email=factory@localhost"],
    ...["commit", "--quiet", "--allow-empty", "--message", "Workspace"],
  );
  // Without renames, a file moved out of a directory counts as a change there.
  const changed = git(repoDir, "diff", "--name-only", "-z", "--no-renames", mergeBase, headSha);
  return changed.split("\0").filter((path) => path !== "");
}
