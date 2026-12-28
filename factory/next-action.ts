/** The event that started a run. */
export type Trigger =
  | {
      readonly type: "labeled";
      readonly label: string;
      /** When the label was last added, or null if GitHub doesn't say. */
      readonly labelledAt: string | null;
    }
  | { readonly type: "opened" | "ready_for_review" | (string & {}); readonly label?: never };

/** A verdict the factory already posted on the PR. */
export interface PastReview {
  readonly sha: string;
  /** ISO 8601 in UTC, as GitHub writes it, so times compare as text. */
  readonly finishedAt: string;
}

/** What is known about a PR when an event on it starts a run. */
export interface PrState {
  readonly trigger: Trigger;
  /** Who opened the PR, marked it ready or added the label. */
  readonly sender: string;
  readonly author: string;
  readonly isFork: boolean;
  readonly isDraft: boolean;
  readonly headSha: string;
  readonly reviews: readonly PastReview[];
}

export type NextAction =
  | { readonly action: "review" }
  /** A trusted request that an earlier review already answers. */
  | { readonly action: "skip"; readonly reason: string }
  /** Not a request the factory acts on. */
  | { readonly action: "none"; readonly reason: string };

/** Decides what the factory does next. Every trust rule lives here. */
export function nextAction(pr: PrState, trustedLogins: readonly string[]): NextAction {
  const none = (reason: string): NextAction => ({ action: "none", reason });
  if (pr.isFork) return none("the PR comes from a fork");
  if (!trustedLogins.includes(pr.author)) return none("the PR author is not trusted");
  if (!trustedLogins.includes(pr.sender)) return none("the person who triggered this is not trusted");

  const { trigger } = pr;
  const ofThisCommit = pr.reviews.filter(({ sha }) => sha === pr.headSha);
  if (trigger.label !== undefined) {
    if (trigger.label !== "review") return none("the label is not `review`");
    const { labelledAt } = trigger;
    if (labelledAt !== null && ofThisCommit.some(({ finishedAt }) => finishedAt > labelledAt)) {
      return { action: "skip", reason: "a review of this commit finished after the label was added" };
    }
    return { action: "review" };
  }
  if (trigger.type !== "opened" && trigger.type !== "ready_for_review") {
    return none(`nothing is done on \`${trigger.type}\``);
  }
  if (pr.isDraft) return none("the PR is a draft");
  if (ofThisCommit.length > 0) return { action: "skip", reason: "this commit was already reviewed" };
  return { action: "review" };
}
