/** Runs in a job of its own when the review job did not succeed: say so on the PR. */
import { runUrl } from "./files.ts";
import { comment } from "./github.ts";
import { nextAction } from "./next-action.ts";
import { readPr } from "./pr-state.ts";
import { renderFailure } from "./review.ts";
import { trustedLogins } from "./settings.ts";

const { repo, pr, state } = readPr();
// Decide again: a review is still due only if this run owed one and posted none.
const next = nextAction(state, trustedLogins);
if (next.action === "review") {
  comment(repo, pr.number, renderFailure(runUrl()));
} else {
  console.log(`::notice::No note left on the PR: ${next.reason}.`);
}
