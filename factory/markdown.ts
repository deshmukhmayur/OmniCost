const MAX_TEXT = 2000;

/**
 * Agent text is steered by untrusted input: no HTML comments and no mentions,
 * broken up with an invisible character so that the text still reads the same.
 * GitHub decodes character references before it looks for mentions and issue
 * links, so `&commat;name` notifies too. Only the ones for `&<>"` are left.
 */
export const inert = (text: string): string =>
  text
    .replaceAll("\u200b", "")
    .replaceAll("<!--", "<\u200b!--")
    .replaceAll("@", "@\u200b")
    .replaceAll(/&(?!(?:amp|lt|gt|quot);)(?=#|\w+;)/g, "&\u200b");

/** `inert`, with a bounded length. */
export function safe(text: string): string {
  const cut = text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
  return inert(cut).trim();
}

/** A path as inline code that it can't break out of. */
export const code = (path: string) => `\`${safe(path).replaceAll(/[`[\]\r\n]/g, "")}\``;

/** The end of a program's output as a code block that it can't break out of. */
export function outputBlock(output: string): string {
  const end = output.replaceAll(/\u001b\[[0-9;]*[A-Za-z]/g, "").trim().slice(-MAX_TEXT);
  return `\`\`\`text\n${safe(end).replaceAll("```", "~~~")}\n\`\`\``;
}

/** Text exactly as it is, in a code block with a fence longer than any in it, so it can't break out. */
export function verbatimBlock(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}markdown\n${text}\n${fence}`;
}

const MAX_NAMED = 10;

/** Paths as inline code, the first few by name. */
export function codeList(paths: readonly string[]): string {
  const named = paths.slice(0, MAX_NAMED).map((path) => code(path.slice(0, 200)));
  return named.join(", ") + (paths.length > MAX_NAMED ? ` and ${paths.length - MAX_NAMED} more` : "");
}
