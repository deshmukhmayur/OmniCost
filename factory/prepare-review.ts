/** Step 1, with the GitHub token: decide, take the label, gather the PR. */
import { execFileSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { env, prRefFile, repoDir, workspaceDir } from "./files.ts";
import type { PrRef } from "./files.ts";
import { gh, ghJson } from "./github.ts";
import { nextAction } from "./next-action.ts";
import { readPr } from "./pr-state.ts";
import { trustedLogins } from "./settings.ts";
import { factoryPaths, issueNumbers, writeWorkspace } from "./workspace.ts";
import type { Issue } from "./workspace.ts";

const { repo, pr, state } = readPr();
const next = nextAction(state, trustedLogins);

// A skipped request is answered too, so its label goes as well. The label may
// already be gone, for example when the maintainer re-runs a failed run.
const isOnPr = pr.labels.some(({ name }: { name: string }) => name === "review");
if (next.action !== "none" && state.trigger.type === "labeled" && isOnPr) {
  gh(["api", "--method", "DELETE", `repos/${repo}/issues/${pr.number}/labels/review`]);
}

if (next.action !== "review") {
  console.log(`::notice::No review started: ${next.reason}.`);
} else {
  execFileSync("git", ["fetch", "--quiet", "--no-tags", "origin", pr.head.sha, pr.base.sha], { cwd: repoDir });
  const changed = writeWorkspace(repoDir, workspaceDir, {
    title: pr.title,
    body: pr.body ?? "",
    issues: linkedIssues(),
    baseSha: pr.base.sha,
    headSha: pr.head.sha,
  });
  const ref: PrRef = { number: pr.number, headSha: pr.head.sha, factoryPaths: factoryPaths(changed) };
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
