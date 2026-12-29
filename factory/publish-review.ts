/** Step 3, with the GitHub token again: post the verdict and start what follows it. */
import { logError } from "./safe-errors.ts";
import { readPrRef, readReview, runUrl } from "./files.ts";
import { comment, dispatch, setStatus } from "./github.ts";
import { nextAction } from "./next-action.ts";
import { handOver, readPr } from "./pr-state.ts";
import { renderComment, renderStatus, verdictOf } from "./review.ts";
import { trustedLogins } from "./settings.ts";

const { number, headSha, protectedPaths } = readPrRef();
const review = readReview();
const { repo, state } = readPr("review");
// GitHub's times have no milliseconds, and these are compared as text.
const finishedAt = new Date().toISOString().replace(/\.\d+Z$/, "Z");
const reviews = [...state.reviews, { sha: headSha, verdict: verdictOf(review), finishedAt }];
const next = nextAction({ ...state, trigger: { type: "reviewed" }, reviews }, trustedLogins);

comment(repo, number, renderComment(review, { repo, sha: headSha, runUrl: runUrl(), protectedPaths, next }));
// After the comment, which is the record: a status never stands without one.
// Nothing depends on the status, so failing to set it must not stop the rest.
try {
  setStatus(repo, headSha, renderStatus(review, runUrl()));
} catch (error) {
  logError(error);
  console.log("::warning::The verdict is posted, but its commit status could not be set. The lines above say why.");
}
if (next.action === "rework") dispatch(repo, "factory-rework.yml", number);
else if (next.action === "hand-over") handOver(repo, number);
else console.log(`::notice::Nothing follows this verdict: ${"reason" in next ? next.reason : next.action}.`);
