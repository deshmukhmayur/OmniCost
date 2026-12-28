import assert from "node:assert/strict";
import { test } from "node:test";
import { claudeActivity, logLines } from "./agent-log.ts";

const secret = "sk-ant-oat01-secret";
const message = (text: string) => logLines({ kind: "message", text }, [secret]);
const streamed = (type: string, ...content: object[]) => JSON.stringify({ type, message: { content } });

test("Claude Code's messages and tool calls are read from its stream, in order", () => {
  const line = streamed(
    "assistant",
    { type: "text", text: "Reading the diff." },
    { type: "tool_use", name: "Read", input: { file_path: "changes.diff", limit: 5 } },
    { type: "tool_use", name: "Grep", input: { pattern: "reqwest", path: "pr/src" } },
    { type: "tool_use", name: "Edit", input: { file_path: "a.rs", new_string: "long" } },
  );
  assert.deepEqual(claudeActivity(line).flatMap((activity) => logLines(activity, [secret])), [
    "[agent] Reading the diff.",
    "[agent] > Read changes.diff",
    "[agent] > Grep reqwest pr/src",
    "[agent] > Edit a.rs",
  ]);
});

test("tool results and anything else in the stream are left out", () => {
  const result = streamed("user", { type: "tool_result", content: "file contents" });
  for (const line of [result, '{"type":"result","result":"x"}', "null", "not json", '{"type":"assistant"}']) {
    assert.deepEqual(claudeActivity(line), [], line);
  }
});

test("no logged line can be a workflow command", () => {
  const breaks = ["\n", "\r", "\r\n", "\u2028", "\u0085", "\v", "\n \t"];
  const lines = breaks.flatMap((lineBreak) => message(`hi${lineBreak}::error::x${lineBreak}a ##[error]x`));
  const tool = logLines({ kind: "tool", name: "::error::", target: "x\n::error::y ##[error]z" }, []);
  for (const line of [...lines, ...tool]) {
    // The runner reads `::` at the start of a line, and `##[` anywhere in it.
    assert.match(line, /^\[agent\] /);
    assert.doesNotMatch(line, /##\[|[\r\n\v\u0085\u2028]/);
  }
});

test("terminal escapes are removed, also from inside a legacy command", () => {
  assert.doesNotMatch(message("\u001b[2J##\u0000[error]x").join(""), /[\u0000-\u001f]|##\[/);
});

test("the credential is never logged, whole or cut", () => {
  assert.deepEqual(message(`a ${secret} b`), ["[agent] a *** b"]);
  const target = "x".repeat(290) + secret;
  const [line = ""] = logLines({ kind: "tool", name: "Bash", target }, [secret]);
  assert.doesNotMatch(line, /sk-/);
});

test("a long target is cut and stays on one line", () => {
  const lines = logLines({ kind: "tool", name: "Bash", target: "a\n".repeat(5000) }, []);
  assert.equal(lines.length, 1);
  assert.ok((lines[0]?.length ?? 0) < 400);
});
