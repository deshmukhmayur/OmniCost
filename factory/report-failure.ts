/** Runs in a job of its own when the review job did not succeed: say so on the PR. */
import "./safe-errors.ts";
import { runUrl } from "./files.ts";
import { comment } from "./github.ts";
import { nextAction } from "./next-action.ts";
import { readPr, takeLabel } from "./pr-state.ts";
import { renderFailure, renderStuck } from "./review.ts";
import { trustedLogins } from "./settings.ts";

const { repo, pr, state, wasDraft } = readPr("review");
// Decide again: a review is still due only if this run owed one and posted
// none. Turning the PR into a draft since then doesn't change what it owed.
const next = nextAction({ ...state, isDraft: wasDraft }, trustedLogins);
const posted = state.reviews.find(({ body }) => body.includes(`(${runUrl()})`));
if (next.action === "review") {
  // A run that broke early left it on, and adding it again would do nothing.
  takeLabel(repo, pr);
  comment(repo, pr.number, renderFailure(runUrl()));
} else if (posted?.verdict === "fail") {
  comment(repo, pr.number, renderStuck(runUrl()));
} else {
  console.log(`::notice::No note left on the PR: ${"reason" in next ? next.reason : next.action}.`);
}
