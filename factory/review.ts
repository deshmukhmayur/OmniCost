import { code, codeList, safe } from "./markdown.ts";
import type { NextAction, PastReview } from "./next-action.ts";

/** One problem the review found. `file` is null only for something missing altogether. */
export interface Finding {
  readonly file: string | null;
  readonly line: number | null;
  /** The written rule or issue criterion that was broken. */
  readonly rule: string;
  readonly problem: string;
}

/** What the agent returns. The verdict follows from it: any finding is a fail. */
export interface Review {
  readonly summary: string;
  readonly findings: readonly Finding[];
}

export const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

function parseFinding(value: unknown): Finding {
  const { file, line, rule, problem } = (value ?? {}) as Record<string, unknown>;
  if (file !== null && !isText(file)) throw new Error("finding.file must be a path or null");
  if (line !== null && !(Number.isInteger(line) && (line as number) > 0)) {
    throw new Error("finding.line must be a positive integer or null");
  }
  if (!isText(rule) || !isText(problem)) throw new Error("finding.rule and finding.problem must be text");
  return { file, line: line as number | null, rule, problem };
}

/** Checks the agent's JSON, throwing on anything that is not a `Review`. */
export function parseReview(value: unknown): Review {
  const { summary, findings } = (value ?? {}) as Record<string, unknown>;
  if (!isText(summary)) throw new Error("summary must be text");
  if (!Array.isArray(findings)) throw new Error("findings must be a list");
  return { summary, findings: findings.map(parseFinding) };
}

const MAX_FINDINGS_LENGTH = 50_000;

/** The note that sends a human to files no agent's pass should settle. */
function humanNote(paths: readonly string[]): string[] {
  if (paths.length === 0) return [];
  return [
    `> [!WARNING]\n> **Read these yourself.** This PR changes files that run the factory or shape how it judges code: ${codeList(paths)}.`,
  ];
}

function location({ file, line }: Finding, repo: string, sha: string): string {
  if (file === null) return "Not in the diff";
  const path = file.split("/").map(encodeURIComponent).join("/").replaceAll("(", "%28").replaceAll(")", "%29");
  return `[${code(line === null ? file : `${file}:${line}`)}](https://github.com/${repo}/blob/${sha}/${path}${line === null ? "" : `#L${line}`})`;
}

export interface CommentContext {
  readonly repo: string;
  /** The commit that was read. */
  readonly sha: string;
  /** The Actions run that produced the comment. */
  readonly runUrl: string;
  /** Changed files to flag for human reading. */
  readonly protectedPaths: readonly string[];
  /** What the factory does after this verdict. */
  readonly next: NextAction;
}

/** What to expect after a failed review. */
function nextStep(next: NextAction): string {
  if (next.action === "rework") return "Next, the factory tries to fix these findings and asks for another review.";
  const why = next.action === "hand-over" ? "the factory's tries are used up" : "reason" in next ? next.reason : next.action;
  const label = next.action === "hand-over" ? " This PR is now `ready-for-human`." : "";
  return `The factory stops here: ${why}.${label} Add the \`review\` label to start over.`;
}

/** Any finding is a fail. */
export const verdictOf = (review: Review): PastReview["verdict"] => (review.findings.length === 0 ? "pass" : "fail");

/** A commit status, with the fields GitHub's API takes. */
export interface CommitStatus {
  readonly state: "success" | "failure";
  readonly context: string;
  readonly description: string;
  readonly target_url: string;
}

/** The verdict as a status for the commit that was read. */
export function renderStatus(review: Review, runUrl: string): CommitStatus {
  const count = review.findings.length;
  return {
    state: verdictOf(review) === "pass" ? "success" : "failure",
    // Unlike any job's name: a green job only means that the review ran.
    context: "factory/verdict",
    description: count === 0 ? "No findings" : `${count} finding${count === 1 ? "" : "s"}`,
    target_url: runUrl,
  };
}

/** The PR comment. Its first line is the marker `readVerdict` reads. */
export function renderComment(review: Review, { repo, sha, runUrl, protectedPaths, next }: CommentContext): string {
  const verdict = verdictOf(review);
  const items: string[] = [];
  let length = 0;
  for (const finding of review.findings) {
    const item = `- ${location(finding, repo, sha)}: **${safe(finding.rule)}**\n\n  ${safe(finding.problem).replaceAll("\n", "\n  ")}`;
    length += item.length;
    if (length > MAX_FINDINGS_LENGTH) break;
    items.push(item);
  }
  const cut = review.findings.length - items.length;
  if (cut > 0) items.push(`- …and ${cut} more findings, cut to fit in one comment.`);
  return [
    `<!-- factory:review ${JSON.stringify({ verdict, sha })} -->`,
    `## Review: ${verdict === "pass" ? "✅ pass" : "❌ fail"}`,
    `Read commit ${sha} in [this run](${runUrl}).`,
    ...humanNote(protectedPaths),
    safe(review.summary),
    ...items,
    ...(verdict === "fail" ? [nextStep(next)] : []),
  ].join("\n\n").replace("\n\n", "\n");
}

/**
 * The verdict in a comment and the commit it is about, or null for any other
 * comment. Check the comment's author first: anyone can write one of these.
 */
export function readVerdict(body: string): Pick<PastReview, "sha" | "verdict"> | null {
  const marker = /^<!-- factory:review \{"verdict":"(pass|fail)","sha":"([0-9a-f]{40})"\} -->\r?(?:\n|$)/.exec(body);
  return marker ? { verdict: marker[1] as PastReview["verdict"], sha: marker[2] as string } : null;
}

/** The PR comment for a run that ended without a verdict. */
export const renderFailure = (runUrl: string): string =>
  [
    "## Review: ⚠️ did not finish",
    `[This run](${runUrl}) crashed, timed out or was cancelled, so there is no verdict. Its log says why.`,
    "Add the `review` label to try again.",
  ].join("\n\n");

/** The PR comment for a run that posted its verdict and then broke. */
export const renderStuck = (runUrl: string): string =>
  [
    "## Review: ⚠️ stopped after the verdict",
    `[This run](${runUrl}) broke after posting its verdict, so what should follow may not happen. Its log says why.`,
    "Add the `review` label to start over.",
  ].join("\n\n");
