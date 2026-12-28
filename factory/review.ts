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

const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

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

const MAX_TEXT = 2000;
const MAX_FINDINGS_LENGTH = 50_000;

/** Agent text is steered by untrusted input: no HTML comments, no mentions, bounded length. */
function safe(text: string): string {
  const cut = text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
  return cut.replaceAll("<!--", "<\u200b!--").replaceAll("@", "@\u200b").trim();
}

/** A path as inline code that it can't break out of. */
const code = (path: string) => `\`${safe(path).replaceAll(/[`[\]\r\n]/g, "")}\``;

const MAX_FLAGGED = 10;

/** The note that sends a human to files no agent's pass should settle. */
function humanNote(paths: readonly string[]): string[] {
  if (paths.length === 0) return [];
  const named = paths.slice(0, MAX_FLAGGED).map((path) => code(path.slice(0, 200)));
  const more = paths.length > MAX_FLAGGED ? ` and ${paths.length - MAX_FLAGGED} more` : "";
  return [
    `> [!WARNING]\n> **Read these yourself.** This PR changes workflow or factory files: ${named.join(", ")}${more}.`,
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
  readonly factoryPaths: readonly string[];
}

/** The PR comment. Its first line is the marker `reviewedSha` reads. */
export function renderComment(review: Review, { repo, sha, runUrl, factoryPaths }: CommentContext): string {
  const verdict = review.findings.length === 0 ? "pass" : "fail";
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
    ...humanNote(factoryPaths),
    safe(review.summary),
    ...items,
  ].join("\n\n").replace("\n\n", "\n");
}

/**
 * The commit a verdict comment is about, or null for any other comment. Check
 * the comment's author first: anyone can write one of these.
 */
export function reviewedSha(body: string): string | null {
  return /^<!-- factory:review \{"verdict":"(?:pass|fail)","sha":"([0-9a-f]{40})"\} -->\r?(?:\n|$)/.exec(body)?.[1] ?? null;
}

/** The PR comment for a run that ended without a verdict. */
export const renderFailure = (runUrl: string): string =>
  [
    "## Review: ⚠️ did not finish",
    `[This run](${runUrl}) crashed, timed out or was cancelled, so there is no verdict. Its log says why.`,
    "Add the `review` label to try again.",
  ].join("\n\n");
