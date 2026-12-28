import { readFileSync } from "node:fs";
import { env } from "./files.ts";
import { gh, ghJson, ghPages } from "./github.ts";
import { FACTORY_LOGIN } from "./next-action.ts";
import type { PastReview, PrState, Task, Trigger } from "./next-action.ts";
import { readVerdict } from "./review.ts";

/** A verdict with the comment that carries it. */
interface PostedReview extends PastReview {
  readonly body: string;
}

/**
 * The PR behind this run's event as GitHub has it now, what the decision needs
 * to know of it, and whether it was a draft when the event happened. `task` is
 * what this workflow does when it is dispatched.
 */
export function readPr(task: Task) {
  const repo = env("GITHUB_REPOSITORY");
  const event = JSON.parse(readFileSync(env("GITHUB_EVENT_PATH"), "utf8"));
  const pr = ghJson(["api", `repos/${repo}/pulls/${prNumber(event)}`]);
  const requests = ghPages(`repos/${repo}/issues/${pr.number}/events`)
    .filter((entry) => entry.event === "labeled" && entry.label?.name === "review")
    .map((entry) => ({ by: (entry.actor?.login ?? "") as string, at: entry.created_at as string }));
  const reviews: PostedReview[] = pastReviews(repo, pr.number);
  const state = {
    trigger: trigger(event, task, requests),
    sender: event.sender.login,
    author: pr.user.login,
    // A deleted fork has no head repo.
    isFork: pr.head.repo?.full_name !== repo,
    isDraft: pr.draft,
    isOpen: pr.state === "open",
    headSha: pr.head.sha,
    reviews,
    requests,
  } satisfies PrState;
  return { repo, pr, state, wasDraft: (event.pull_request?.draft ?? false) as boolean };
}

/** Removes the `review` label, if it is still there: a re-run finds it gone. */
export function takeLabel(repo: string, pr: any): void {
  if (!pr.labels.some(({ name }: { name: string }) => name === "review")) return;
  gh(["api", "--method", "DELETE", `repos/${repo}/issues/${pr.number}/labels/review`]);
}

/** Tells the maintainer that the factory is done with a PR. */
export const handOver = (repo: string, number: number) =>
  gh(["api", `repos/${repo}/issues/${number}/labels`, "-f", "labels[]=ready-for-human"]);

function prNumber(event: any): number {
  if (event.pull_request) return event.pull_request.number;
  // As the concurrency group spells it: "011" would wait in a queue of its own.
  const { pr } = event.inputs;
  if (!/^[1-9]\d*$/.test(pr)) throw new Error("The `pr` input is not a PR number");
  return Number(pr);
}

function trigger(event: any, task: Task, requests: PrState["requests"]): Trigger {
  if (!event.pull_request) return { type: "dispatched", task, ref: event.ref };
  if (event.action === "opened" || event.action === "ready_for_review") return { type: event.action };
  if (event.action !== "labeled") return { type: "other", event: event.action };
  // The event itself doesn't say when the label was added.
  const labelledAt = requests.map(({ at }) => at).sort().at(-1) ?? null;
  return { type: "labeled", label: event.label.name, labelledAt };
}

function pastReviews(repo: string, number: number): PostedReview[] {
  return ghPages(`repos/${repo}/issues/${number}/comments`)
    .filter((comment) => comment.user?.login === FACTORY_LOGIN)
    .flatMap((comment) => {
      const verdict = readVerdict(comment.body ?? "");
      return verdict === null ? [] : [{ ...verdict, finishedAt: comment.created_at, body: comment.body }];
    });
}
