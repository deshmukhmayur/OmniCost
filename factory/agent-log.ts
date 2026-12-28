/** One thing an agent did, as shown in the Actions log. */
export type Activity =
  | { readonly kind: "message"; readonly text: string }
  | { readonly kind: "tool"; readonly name: string; readonly target: string };

const MAX_TARGET = 300;

/**
 * Makes text that an agent, and so a PR, had a hand in safe to print in a
 * public Actions log. Every line gets a prefix because the runner obeys `::`
 * at the start of a line, and `##[` is broken up because it obeys that
 * anywhere (ActionCommand.cs in actions/runner).
 */
export function safeLines(text: string, secrets: readonly string[], prefix = "[agent]"): string[] {
  let safe = text.replaceAll(/\r\n|[\r\u0085\u2028\u2029]/g, "\n").replaceAll(/[^\P{Cc}\n]/gu, " ");
  for (const secret of secrets) safe = safe.replaceAll(secret, "***");
  return safe
    .replaceAll("##[", "## [")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => `${prefix} ${line}`);
}

/** The log lines for one activity, without the secrets given. */
export function logLines(activity: Activity, secrets: readonly string[]): string[] {
  if (activity.kind === "message") return safeLines(activity.text, secrets);
  const line = safeLines(`> ${activity.name} ${activity.target}`.replaceAll(/\s+/g, " ").trim(), secrets).join(" ");
  // Cut last: a credential cut in half would no longer be recognised.
  return [line.length > MAX_TARGET ? `${line.slice(0, MAX_TARGET)}…` : line];
}

/** The tool inputs that say what a call acts on. Never the content it writes. */
const TARGET_FIELDS = ["command", "file_path", "pattern", "path", "glob"];

/**
 * Reads one line of Claude Code's `stream-json` output. Sandcastle's own
 * `toolCall` events leave out Read, Grep, Glob and Edit, and its `text` events
 * may split a message, and a credential in it, in two.
 */
export function claudeActivity(line: string): Activity[] {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return [];
  }
  const content = event?.type === "assistant" ? event.message?.content : undefined;
  if (!Array.isArray(content)) return [];
  return content.flatMap((block): Activity[] => {
    if (block?.type === "text") return [{ kind: "message", text: String(block.text) }];
    if (block?.type !== "tool_use") return [];
    const target = TARGET_FIELDS.map((field) => block.input?.[field]).filter((value) => typeof value === "string");
    return [{ kind: "tool", name: String(block.name), target: target.join(" ") }];
  });
}
