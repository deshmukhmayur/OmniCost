import { inert, verbatimBlock } from "./markdown.ts";
import { issueNumbers } from "./workspace.ts";

/** What the script needs from the PR on GitHub to change its description. */
export interface PrDescription {
  /** The description as it is now. */
  readonly read: () => string;
  /** The issues GitHub closes when the PR merges, by its own reading. */
  readonly closes: () => string[];
  /** Posts a comment and returns its URL. */
  readonly keepCopy: (comment: string) => string;
  /** Replaces the description and returns it as GitHub stored it. */
  readonly write: (text: string) => string;
  /** Waits until `closes` has caught up with a `write`: GitHub updates it a moment later. */
  readonly settle: () => Promise<void>;
}

export type DescriptionChange =
  | { readonly rewritten: true; readonly copyUrl: string }
  /** `why` completes "The description was not changed: …". */
  | { readonly rewritten: false; readonly why: string };

/** Longer than any description needs to be, and well within GitHub's limit of 65,536. */
const MAX_LENGTH = 20_000;
const MAX_COMMENT_LENGTH = 65_000;

const normalised = (text: string) => text.replaceAll("\r\n", "\n").trimEnd();

/** What the agent made of its copy of the description, safe to post, or null if it left it alone. */
export const proposedDescription = (original: string, edited: string): string | null =>
  normalised(edited) === normalised(original) ? null : inert(normalised(edited));

/**
 * Every phrase that could link an issue: a keyword and what it is followed by,
 * in any form GitHub knows (`#1`, `GH-1`, `owner/repo#1`, a URL), Markdown
 * around it aside. It finds more than GitHub does, on purpose: phrases that
 * all stay the same can't link anything else.
 */
function linkPhrases(body: string): string[] {
  const issue = String.raw`(?:https?://[\w.]*github\.com/[\w.-]+/[\w.-]+/(?:issues|pull)/\d+|(?:[\w.-]+/[\w.-]+)?#\d+|GH-\d+)\w*`;
  const between = String.raw`(?:[^\p{L}\p{N}]|\band\b){0,40}?(?:(?<=\[)[^[\]]{0,200}\]\(<?)?`;
  const keyword = String.raw`(?<![\p{L}\p{N}])(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs)`;
  const phrase = new RegExp(`${keyword}${between}${issue}(?:${between}${issue})*`, "giu");
  const text = body
    .replaceAll(/\\(?=[!-/:-@[-`{-~])/g, "")
    .replaceAll(/<\/?[a-z][\w-]*(?:\s[^<>]*)?\/?>|[*_~]/gi, "")
    .replaceAll(/\s+/g, " ");
  return (text.match(phrase) ?? []).sort();
}

/** Without comments and code, where GitHub reads no links. */
const withoutCode = (body: string) =>
  normalised(body)
    .replaceAll(/<!--[^]*?(?:-->|$)/g, "")
    .replaceAll(/^ {0,3}(`{3,}|~{3,})[^]*?(?:^ {0,3}\1[`~]*[ \t]*$|$(?![^]))/gm, "")
    .replaceAll(/^(?: {4}|\t).*$/gm, "")
    .replaceAll(/(?<!`)(`+)(?!`)[^]*?(?<!`)\1(?!`)/g, "");

const same = (a: readonly unknown[], b: readonly unknown[]) => JSON.stringify(a) === JSON.stringify(b);

const sameLinks = (a: string, b: string) =>
  same(issueNumbers(a).sort(), issueNumbers(b).sort()) &&
  same(linkPhrases(a), linkPhrases(b)) &&
  same(linkPhrases(withoutCode(a)), linkPhrases(withoutCode(b)));

const renderCopy = (description: string) =>
  [
    "## Rework: the description until now",
    "The factory is about to replace this PR's description. This is the text it had, so that nothing is lost.",
    verbatimBlock(description),
  ].join("\n\n");

const kept = (why: string): DescriptionChange => ({ rewritten: false, why });
const keptTheirs = kept("someone edited it while this ran, so theirs was kept.");

/** An answer that can't be had counts as no, so that no text stays unchecked. */
function closesStill(pr: PrDescription, issues: readonly string[]): boolean {
  try {
    return same(pr.closes(), issues);
  } catch {
    return false;
  }
}

/**
 * Replaces a PR's description, unless a person changed it since `atStart` or
 * the new text breaks a rule. The old text is posted first, so a run that
 * breaks at any point has lost nothing.
 */
export async function rewriteDescription(
  pr: PrDescription,
  { atStart, proposed }: { readonly atStart: string; readonly proposed: string },
): Promise<DescriptionChange> {
  if (pr.read() !== atStart) return keptTheirs;
  if (proposed.trim() === "") return kept("the agent's new text is empty.");
  if (proposed.length > MAX_LENGTH) return kept(`the agent's new text is longer than ${MAX_LENGTH} characters.`);
  if (!sameLinks(atStart, proposed)) return kept("the agent's new text changes its issue links.");
  const copy = renderCopy(atStart);
  if (copy.length > MAX_COMMENT_LENGTH) return kept("the old text is too long to keep in a comment.");

  const closes = pr.closes();
  const copyUrl = pr.keepCopy(copy);
  // GitHub has no "update only if unchanged", so this looks again right before.
  if (pr.read() !== atStart) return keptTheirs;
  const written = pr.write(proposed);
  await pr.settle();
  if (closesStill(pr, closes)) return { rewritten: true, copyUrl };
  const now = pr.read();
  if (now !== written && now !== atStart) return keptTheirs;
  pr.write(atStart);
  return kept("GitHub did not confirm that the agent's new text has the same issue links, so the old one was put back.");
}
