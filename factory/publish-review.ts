/** Step 3, with the GitHub token again: post the verdict and start what follows it. */
import "./safe-errors.ts";
import { readPrRef, readReview, runUrl } from "./files.ts";
import { comment, dispatch } from "./github.ts";
import { nextAction } from "./next-action.ts";
import { handOver, readPr } from "./pr-state.ts";
import { renderComment, verdictOf } from "./review.ts";
import { trustedLogins } from "./settings.ts";

const { number, headSha, protectedPaths } = readPrRef();
const review = readReview();
const { repo, state } = readPr("review");
// GitHub's times have no milliseconds, and these are compared as text.
const finishedAt = new Date().toISOString().replace(/\.\d+Z$/, "Z");
const reviews = [...state.reviews, { sha: headSha, verdict: verdictOf(review), finishedAt }];
const next = nextAction({ ...state, trigger: { type: "reviewed" }, reviews }, trustedLogins);

comment(repo, number, renderComment(review, { repo, sha: headSha, runUrl: runUrl(), protectedPaths, next: next.action }));
if (next.action === "rework") dispatch(repo, "factory-rework.yml", number);
else if (next.action === "hand-over") handOver(repo, number);
else console.log(`::notice::Nothing follows this verdict: ${"reason" in next ? next.reason : next.action}.`);
