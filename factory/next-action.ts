/** What a run can be asked to do. */
export type Task = "review" | "rework";

/** What a decision is needed on. */
export type Trigger =
  | {
      readonly type: "labeled";
      readonly label: string;
      /** When the label was last added, or null if GitHub doesn't say. */
      readonly labelledAt: string | null;
    }
  | { readonly type: "opened" | "ready_for_review" }
  /** One run started another, or a person used the Actions tab. */
  | { readonly type: "dispatched"; readonly task: Task; readonly ref: string }
  /** This run has just reached a verdict. */
  | { readonly type: "reviewed" }
  | { readonly type: "other"; readonly event: string };

/** A verdict the factory reached on the PR. */
export interface PastReview {
  readonly sha: string;
  readonly verdict: "pass" | "fail";
  /** ISO 8601 in UTC, as GitHub writes it, so times compare as text. */
  readonly finishedAt: string;
}

/** What is known about a PR when a decision is needed. */
export interface PrState {
  readonly trigger: Trigger;
  /** Who opened the PR, marked it ready, added the label or dispatched the run. */
  readonly sender: string;
  readonly author: string;
  readonly isFork: boolean;
  readonly isDraft: boolean;
  readonly isOpen: boolean;
  readonly headSha: string;
  /** Oldest first. */
  readonly reviews: readonly PastReview[];
  /** Each time the `review` label was added, by anyone. */
  readonly requests: readonly { readonly by: string; readonly at: string }[];
}

export type NextAction =
  | { readonly action: "review" }
  /** Fix what the last review found. */
  | { readonly action: "rework" }
  /** The factory has had its tries, so the maintainer takes over. */
  | { readonly action: "hand-over" }
  /** A trusted request with nothing left to do. */
  | { readonly action: "skip"; readonly reason: string }
  /** Not a request the factory acts on. */
  | { readonly action: "none"; readonly reason: string };

/** Who the workflows' own token acts as: it posts the verdicts and dispatches runs. */
export const FACTORY_LOGIN = "github-actions[bot]";

/** Failed reviews since the maintainer last asked for one, before they take over. */
const MAX_FAILED_REVIEWS = 2;

const none = (reason: string): NextAction => ({ action: "none", reason });
const skip = (reason: string): NextAction => ({ action: "skip", reason });

/** Decides what the factory does next. Every rule on who may start a run, and on when the loop stops, lives here. */
export function nextAction(pr: PrState, trustedLogins: readonly string[]): NextAction {
  const { trigger } = pr;
  if (pr.isFork) return none("the PR comes from a fork");
  if (!trustedLogins.includes(pr.author)) return none("the PR author is not trusted");
  const isFactory = pr.sender === FACTORY_LOGIN && (trigger.type === "dispatched" || trigger.type === "reviewed");
  if (!isFactory && !trustedLogins.includes(pr.sender)) return none("the person who triggered this is not trusted");

  const ofThisCommit = pr.reviews.filter(({ sha }) => sha === pr.headSha);
  if (trigger.type === "other") return none(`nothing is done on \`${trigger.event}\``);
  if (trigger.type === "reviewed") return afterVerdict(pr, trustedLogins);
  if (trigger.type === "labeled") {
    if (trigger.label !== "review") return none("the label is not `review`");
    const { labelledAt } = trigger;
    if (labelledAt !== null && ofThisCommit.some(({ finishedAt }) => finishedAt > labelledAt)) {
      return skip("a review of this commit finished after the label was added");
    }
    return { action: "review" };
  }
  if (trigger.type === "dispatched") {
    if (trigger.ref !== "refs/heads/main") return none("the run was not dispatched from `main`");
    if (trigger.task === "rework") return afterVerdict(pr, trustedLogins);
    if (!pr.isOpen) return skip("the PR is closed");
  } else if (pr.isDraft) {
    return none("the PR is a draft");
  }
  if (ofThisCommit.length > 0) return skip("this commit was already reviewed");
  return { action: "review" };
}

/**
 * The loop cap. It counts posted verdicts only, so a run that crashed or was
 * skipped can neither use up a try nor lead to another run.
 */
function afterVerdict(pr: PrState, trustedLogins: readonly string[]): NextAction {
  if (!pr.isOpen) return skip("the PR is closed");
  const lastRequest = pr.requests
    .filter(({ by }) => trustedLogins.includes(by))
    .reduce((latest, { at }) => (at > latest ? at : latest), "");
  const reviews = pr.reviews.filter(({ finishedAt }) => finishedAt > lastRequest);
  const last = reviews.at(-1);
  if (last?.sha !== pr.headSha) return skip("the latest commit has no verdict since a review was last asked for");
  if (last.verdict === "pass") return skip("the review passed");
  const failed = reviews.filter(({ verdict }) => verdict === "fail").length;
  return { action: failed < MAX_FAILED_REVIEWS ? "rework" : "hand-over" };
}
