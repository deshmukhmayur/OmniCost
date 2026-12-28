import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { prRefFile, repoDir, workspaceDir } from "./files.ts";
import type { PrRef } from "./files.ts";
import { closingIssues, ghJson } from "./github.ts";
import { issueNumbers, protectedPaths, writeWorkspace } from "./workspace.ts";
import type { Issue } from "./workspace.ts";

/** Writes a PR out as files for an agent, and what the later steps need to know of it. */
export function gatherPr(repo: string, pr: any): void {
  execFileSync("git", ["fetch", "--quiet", "--no-tags", "origin", pr.head.sha, pr.base.sha], { cwd: repoDir });
  const changed = writeWorkspace(repoDir, workspaceDir, {
    title: pr.title,
    body: pr.body ?? "",
    issues: linkedIssues(repo, pr),
    baseSha: pr.base.sha,
    headSha: pr.head.sha,
  });
  const ref: PrRef = {
    number: pr.number,
    headSha: pr.head.sha,
    headRef: pr.head.ref,
    description: pr.body ?? "",
    protectedPaths: protectedPaths(changed),
  };
  writeFileSync(prRefFile, JSON.stringify(ref));
}

/** Issues linked on GitHub or in the description. */
function linkedIssues(repo: string, pr: any): Issue[] {
  const numbers = new Set<number>(issueNumbers(pr.body ?? ""));
  for (const issue of closingIssues(repo, pr.number)) if (issue.repo === repo) numbers.add(issue.number);
  return [...numbers].map((number) => {
    try {
      const { title, body } = ghJson(["api", `repos/${repo}/issues/${number}`]);
      return { number, title, body: body ?? "" };
    } catch {
      return { number, title: "Unreadable issue", body: "This linked issue could not be read." };
    }
  });
}
