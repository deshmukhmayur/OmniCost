import { readFileSync } from "node:fs";
import { env } from "./files.ts";
import { gh, ghJson, ghPages } from "./github.ts";
import type { PastReview, PrState, Trigger } from "./next-action.ts";
import { reviewedSha } from "./review.ts";

/** Anyone can post a comment that looks like a verdict. Only this login's count. */
const FACTORY_LOGIN = "github-actions[bot]";

/**
 * The PR behind this run's event as GitHub has it now, what the decision needs
 * to know of it, and whether it was a draft when the event happened.
 */
export function readPr() {
  const repo = env("GITHUB_REPOSITORY");
  const event = JSON.parse(readFileSync(env("GITHUB_EVENT_PATH"), "utf8"));
  const pr = ghJson(["api", `repos/${repo}/pulls/${event.pull_request.number}`]);
  const state: PrState = {
    trigger: trigger(repo, event),
    sender: event.sender.login,
    author: pr.user.login,
    // A deleted fork has no head repo.
    isFork: pr.head.repo?.full_name !== repo,
    isDraft: pr.draft,
    headSha: pr.head.sha,
    reviews: pastReviews(repo, pr.number),
  };
  return { repo, pr, state, wasDraft: event.pull_request.draft as boolean };
}

/** Removes the `review` label, if it is still there: a re-run finds it gone. */
export function takeLabel(repo: string, pr: any): void {
  if (!pr.labels.some(({ name }: { name: string }) => name === "review")) return;
  gh(["api", "--method", "DELETE", `repos/${repo}/issues/${pr.number}/labels/review`]);
}

function trigger(repo: string, event: any): Trigger {
  if (event.action === "opened" || event.action === "ready_for_review") return { type: event.action };
  if (event.action !== "labeled") return { type: "other", event: event.action };
  const label: string = event.label.name;
  // The event itself doesn't say when the label was added.
  const added = ghPages(`repos/${repo}/issues/${event.pull_request.number}/events`)
    .filter((entry) => entry.event === "labeled" && entry.label?.name === label)
    .map((entry): string => entry.created_at)
    .sort();
  return { type: "labeled", label, labelledAt: added.at(-1) ?? null };
}

function pastReviews(repo: string, number: number): PastReview[] {
  return ghPages(`repos/${repo}/issues/${number}/comments`)
    .filter((comment) => comment.user?.login === FACTORY_LOGIN)
    .flatMap((comment) => {
      const sha = reviewedSha(comment.body ?? "");
      return sha === null ? [] : [{ sha, finishedAt: comment.created_at }];
    });
}
