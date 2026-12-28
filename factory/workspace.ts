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

/**
 * Lays out what the agent reads. Everything from the PR goes in as files, so
 * none of it reaches the prompt, and nothing at the top level is named by it.
 */
export function writeWorkspace(repoDir: string, dir: string, material: ReviewMaterial): void {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const { title, body, issues, baseSha, headSha } = material;

  mkdirSync(join(dir, "issues"), { recursive: true });
  writeFileSync(join(dir, "pr.md"), `# ${title}\n\n${body}\n`);
  for (const issue of issues) {
    writeFileSync(join(dir, "issues", `${issue.number}.md`), `# ${issue.title}\n\n${issue.body}\n`);
  }

  const mergeBase = git(repoDir, "merge-base", baseSha, headSha).trim();
  const diff = git(repoDir, "diff", "--no-ext-diff", "--no-textconv", "--no-color", mergeBase, headSha);
  writeFileSync(join(dir, "changes.diff"), diff);
  const omitted = writeSnapshot(repoDir, headSha, join(dir, "pr"));
  writeFileSync(join(dir, "omitted.txt"), omitted.map((path) => `${path}\n`).join(""));

  // Sandcastle only runs in a git repository with a commit.
  git(dir, "init", "--quiet");
  git(
    dir,
    ...["-c", "user.name=factory", "-c", "user.email=factory@localhost"],
    ...["commit", "--quiet", "--allow-empty", "--message", "Review workspace"],
  );
}
