const MAX_TEXT = 2000;

/** Agent text is steered by untrusted input: no HTML comments, no mentions, bounded length. */
export function safe(text: string): string {
  const cut = text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
  return cut.replaceAll("<!--", "<\u200b!--").replaceAll("@", "@\u200b").trim();
}

/** A path as inline code that it can't break out of. */
export const code = (path: string) => `\`${safe(path).replaceAll(/[`[\]\r\n]/g, "")}\``;

/** The end of a program's output as a code block that it can't break out of. */
export function outputBlock(output: string): string {
  const end = output.replaceAll(/\u001b\[[0-9;]*[A-Za-z]/g, "").trim().slice(-MAX_TEXT);
  return `\`\`\`text\n${safe(end).replaceAll("```", "~~~")}\n\`\`\``;
}

const MAX_NAMED = 10;

/** Paths as inline code, the first few by name. */
export function codeList(paths: readonly string[]): string {
  const named = paths.slice(0, MAX_NAMED).map((path) => code(path.slice(0, 200)));
  return named.join(", ") + (paths.length > MAX_NAMED ? ` and ${paths.length - MAX_NAMED} more` : "");
}
