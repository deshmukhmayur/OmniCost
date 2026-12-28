/** What is known about a PR when a label lands on it. */
export interface PrState {
  readonly label: string;
  readonly labeller: string;
  readonly author: string;
  readonly isFork: boolean;
}

export type NextAction =
  | { readonly action: "review" }
  | { readonly action: "none"; readonly reason: string };

/** Decides what the factory does next. Every trust rule lives here. */
export function nextAction(pr: PrState, trustedLogins: readonly string[]): NextAction {
  const none = (reason: string): NextAction => ({ action: "none", reason });
  if (pr.isFork) return none("the PR comes from a fork");
  if (!trustedLogins.includes(pr.author)) return none("the PR author is not trusted");
  if (!trustedLogins.includes(pr.labeller)) return none("the labeller is not trusted");
  if (pr.label !== "review") return none("the label is not `review`");
  return { action: "review" };
}
