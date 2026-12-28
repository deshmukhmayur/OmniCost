/**
 * Step 4, with the GitHub token again: update the description if the agent's
 * changes made it wrong, say what came of it all and ask for the next review.
 * If one of these fails the rest don't happen, so no review reads an outdated
 * description, and the report-failure job says so on the PR.
 */
import "./safe-errors.ts";
import { setTimeout } from "node:timers/promises";
import { rewriteDescription } from "./description.ts";
import { env, readPrRef, readRework, runUrl } from "./files.ts";
import { closingIssues, comment, dispatch, ghJson } from "./github.ts";
import { handOver } from "./pr-state.ts";
import { needsHuman, renderRework } from "./rework-comment.ts";

const repo = env("GITHUB_REPOSITORY");
const { number, headSha, description: atStart } = readPrRef();
const end = readRework();
if (end.outcome === "ready") throw new Error("The commit was not pushed");

const fetchPr = () => ghJson(["api", `repos/${repo}/pulls/${number}`]);
const proposed = end.outcome === "pushed" ? end.description : null;
const change =
  proposed === null
    ? null
    : await rewriteDescription(
        {
          read: () => fetchPr().body ?? "",
          closes: () => closingIssues(repo, number).map((issue) => `${issue.repo}#${issue.number}`).sort(),
          keepCopy: (body) => comment(repo, number, body).trim(),
          write: (body) =>
            ghJson(["api", "--method", "PATCH", `repos/${repo}/pulls/${number}`, "--input", "-"], JSON.stringify({ body })).body ?? "",
          // It took up to 1.5 seconds when measured.
          settle: () => setTimeout(10_000),
        },
        { atStart, proposed },
      );

comment(repo, number, renderRework(end, runUrl(), change));
if (needsHuman(end)) handOver(repo, number);
if (end.outcome === "pushed") {
  // A review that still sees the old commit would skip it as already reviewed,
  // and one that sees the old description would fail the PR for it.
  const isStale = (pr: any) => pr.head.sha === headSha || (change?.rewritten && (pr.body ?? "") === atStart);
  for (let tries = 30; isStale(fetchPr()); tries--) {
    if (tries === 0) throw new Error("GitHub still shows the PR as it was before the push");
    await setTimeout(2000);
  }
  dispatch(repo, "factory-review.yml", number);
}
