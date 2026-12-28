/** Runs in a job of its own when the review job did not succeed: say so on the PR. */
import "./safe-errors.ts";
import { runUrl } from "./files.ts";
import { comment } from "./github.ts";
import { nextAction } from "./next-action.ts";
import { readPr, takeLabel } from "./pr-state.ts";
import { renderFailure } from "./review.ts";
import { trustedLogins } from "./settings.ts";

const { repo, pr, state, wasDraft } = readPr();
// Decide again: a review is still due only if this run owed one and posted
// none. Turning the PR into a draft since then doesn't change what it owed.
const next = nextAction({ ...state, isDraft: wasDraft }, trustedLogins);
if (next.action === "review") {
  // A run that broke early left it on, and adding it again would do nothing.
  takeLabel(repo, pr);
  comment(repo, pr.number, renderFailure(runUrl()));
} else {
  console.log(`::notice::No note left on the PR: ${next.reason}.`);
}
