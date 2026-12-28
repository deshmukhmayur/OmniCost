/** Step 1, with the GitHub token: decide, and gather the PR and what its review found. */
import "./safe-errors.ts";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { env, runUrl, workspaceDir } from "./files.ts";
import { gatherPr } from "./gather.ts";
import { comment } from "./github.ts";
import { nextAction } from "./next-action.ts";
import { handOver, readPr } from "./pr-state.ts";
import { renderRework } from "./rework-comment.ts";
import { DESCRIPTION_FILE } from "./rework.ts";
import { trustedLogins } from "./settings.ts";

const { repo, pr, state } = readPr("rework");
const next = nextAction(state, trustedLogins);
const review = state.reviews.at(-1);

if (next.action !== "rework" || !review) {
  console.log(`::notice::No rework started: ${"reason" in next ? next.reason : next.action}.`);
} else if (env("APP_IS_SET_UP") !== "true") {
  comment(repo, pr.number, renderRework({ outcome: "not-set-up" }, runUrl()));
  handOver(repo, pr.number);
} else {
  gatherPr(repo, pr);
  // The comment breaks up mentions with an invisible character, which could end up in the code.
  writeFileSync(join(workspaceDir, "review.md"), review.body.replaceAll("\u200b", ""));
  writeFileSync(join(workspaceDir, DESCRIPTION_FILE), pr.body ?? "");
  appendFileSync(env("GITHUB_OUTPUT"), "rework=true\n");
}
