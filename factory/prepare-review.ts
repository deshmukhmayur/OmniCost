/** Step 1, with the GitHub token: decide, take the label, gather the PR. */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { env, prRefFile, repoDir, workspaceDir } from "./files.ts";
import type { PrRef } from "./files.ts";
import { gh, ghJson } from "./github.ts";
import { nextAction } from "./next-action.ts";
import { trustedLogins } from "./settings.ts";
import { issueNumbers, writeWorkspace } from "./workspace.ts";
import type { Issue } from "./workspace.ts";

const repo = env("GITHUB_REPOSITORY");
const event = JSON.parse(readFileSync(env("GITHUB_EVENT_PATH"), "utf8"));
const pr = ghJson(["api", `repos/${repo}/pulls/${event.pull_request.number}`]);

const next = nextAction(
  {
    label: event.label.name,
    labeller: event.sender.login,
    author: pr.user.login,
    // A deleted fork has no head repo.
    isFork: pr.head.repo?.full_name !== repo,
  },
  trustedLogins,
);

if (next.action === "none") {
  console.log(`::notice::No review started: ${next.reason}.`);
} else {
  gh(["api", "--method", "DELETE", `repos/${repo}/issues/${pr.number}/labels/review`]);
  execFileSync("git", ["fetch", "--quiet", "--no-tags", "origin", pr.head.sha, pr.base.sha], { cwd: repoDir });
  writeWorkspace(repoDir, workspaceDir, {
    title: pr.title,
    body: pr.body ?? "",
    issues: linkedIssues(),
    baseSha: pr.base.sha,
    headSha: pr.head.sha,
  });
  const ref: PrRef = { number: pr.number, headSha: pr.head.sha };
  writeFileSync(prRefFile, JSON.stringify(ref));
  appendFileSync(env("GITHUB_OUTPUT"), "review=true\n");
}

/** Issues linked on GitHub or in the description. */
function linkedIssues(): Issue[] {
  const { closingIssuesReferences } = ghJson([
    ...["pr", "view", String(pr.number), "--repo", repo, "--json", "closingIssuesReferences"],
  ]);
  const numbers = new Set<number>(issueNumbers(pr.body ?? ""));
  for (const { number, repository } of closingIssuesReferences) {
    if (`${repository.owner.login}/${repository.name}` === repo) numbers.add(number);
  }
  return [...numbers].map((number) => {
    try {
      const { title, body } = ghJson(["api", `repos/${repo}/issues/${number}`]);
      return { number, title, body: body ?? "" };
    } catch {
      return { number, title: "Unreadable issue", body: "This linked issue could not be read." };
    }
  });
}
