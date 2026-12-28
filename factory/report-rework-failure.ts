/** Runs in a job of its own when the rework job did not succeed: say so on the PR. */
import "./safe-errors.ts";
import { runUrl } from "./files.ts";
import { comment } from "./github.ts";
import { nextAction } from "./next-action.ts";
import { readPr } from "./pr-state.ts";
import { renderReworkFailure } from "./rework-comment.ts";
import { trustedLogins } from "./settings.ts";

const { repo, pr, state } = readPr("rework");
// Rework may no longer be due because this run pushed, so only an untrusted run goes unreported.
const next = nextAction(state, trustedLogins);
if (next.action !== "none") comment(repo, pr.number, renderReworkFailure(runUrl()));
else console.log(`::notice::No note left on the PR: ${next.reason}.`);
