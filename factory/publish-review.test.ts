import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { trustedLogins } from "./settings.ts";

const sha = "0123456789abcdef0123456789abcdef01234567";
const runUrl = "https://github.com/o/r/actions/runs/1/attempts/1";
const author = { login: trustedLogins[0] };
const finding = { file: "src/a.rs", line: 7, rule: "AGENTS.md: strict offline", problem: "Opens a socket." };
const passed = { summary: "Fine.", findings: [] };
const failed = { summary: "One problem.", findings: [finding] };

const events = {
  "a PR event": { action: "opened", pull_request: { number: 7, draft: false }, sender: author },
  rework: { ref: "refs/heads/main", inputs: { pr: "7" }, sender: { login: "github-actions[bot]" } },
};

// Stands in for GitHub: answers what the script reads and records every call.
const fakeGh = `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require("node:fs");
const args = process.argv.slice(2);
const call = args.join(" ");
const input = args.includes("--body-file") ? readFileSync(0, "utf8") : "";
appendFileSync(process.env.GH_CALLS, JSON.stringify({ args, input }) + "\\n");
if (call.includes("/statuses/") && process.env.REFUSE_STATUS) {
  console.error("gh: Resource not accessible by integration (HTTP 403)");
  process.exit(1);
}
if (call.includes("--slurp")) console.log("[[]]");
else if (call === "api repos/o/r/pulls/7") console.log(process.env.FAKE_PR);
else console.log("{}");
`;

/** Runs the workflow's publish step. Without a review, the agent's step crashed. */
function publish(t: TestContext, { event = events["a PR event"] as object, review = null as object | null, refuseStatus = false, head = sha }) {
  const root = mkdtempSync(join(tmpdir(), "factory-publish-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "factory"));
  const file = (name: string, content: string, mode = 0o644) => {
    writeFileSync(join(root, name), content, { mode });
    return join(root, name);
  };
  file("gh", fakeGh, 0o755);
  file("factory/pr-ref.json", JSON.stringify({ number: 7, headSha: sha, protectedPaths: [] }));
  if (review) file("factory/review.json", JSON.stringify(review));
  const calls = join(root, "calls");
  const { status, stdout } = spawnSync(process.execPath, [join(import.meta.dirname, "publish-review.ts")], {
    encoding: "utf8",
    env: {
      PATH: `${root}${delimiter}${process.env["PATH"]}`,
      RUNNER_TEMP: root,
      GITHUB_EVENT_PATH: file("event.json", JSON.stringify(event)),
      GITHUB_REPOSITORY: "o/r",
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_RUN_ID: "1",
      GITHUB_RUN_ATTEMPT: "1",
      GH_CALLS: calls,
      FAKE_PR: JSON.stringify({ number: 7, user: author, head: { sha: head, repo: { full_name: "o/r" } }, draft: false, state: "open", labels: [] }),
      ...(refuseStatus ? { REFUSE_STATUS: "1" } : {}),
    },
  });
  const made: { args: string[]; input: string }[] = existsSync(calls)
    ? readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line))
    : [];
  const to = (part: string) => made.filter(({ args }) => args.join(" ").includes(part));
  return { exitCode: status, log: stdout, statuses: to("/statuses/"), comments: to("pr comment"), reworks: to("factory-rework.yml") };
}

const fields = (args: string[]) => args.filter((_, i) => args[i - 1] === "-f").sort();

for (const [startedBy, event] of Object.entries(events)) {
  for (const [review, state, description] of [
    [passed, "success", "No findings"],
    [failed, "failure", "1 finding"],
  ] as const) {
    test(`a review started by ${startedBy} sets ${state} on the commit it read, linked to the run`, (t) => {
      const { exitCode, statuses, comments, reworks } = publish(t, { event, review });
      assert.equal(exitCode, 0);
      assert.equal(statuses.length, 1);
      const { args } = statuses[0]!;
      assert.ok(args.includes(`repos/o/r/statuses/${sha}`));
      assert.deepEqual(fields(args), [
        "context=factory/verdict",
        `description=${description}`,
        `state=${state}`,
        `target_url=${runUrl}`,
      ]);
      assert.equal(comments.length, 1);
      assert.equal(reworks.length, state === "failure" ? 1 : 0);
    });
  }
}

test("a commit pushed during the review gets no status: the one that was read does", (t) => {
  const { statuses } = publish(t, { review: { ...failed, findings: [finding, finding] }, head: "f".repeat(40) });
  assert.equal(statuses.length, 1);
  assert.ok(statuses[0]!.args.includes(`repos/o/r/statuses/${sha}`));
  assert.ok(statuses[0]!.args.includes("description=2 findings"));
});

test("a status that can't be posted costs neither the comment nor the rework, and the log says so", (t) => {
  const { exitCode, log, statuses, comments, reworks } = publish(t, { review: failed, refuseStatus: true });
  assert.equal(statuses.length, 1);
  assert.match(comments[0]!.input, /"verdict":"fail"/);
  assert.equal(reworks.length, 1);
  assert.equal(exitCode, 0);
  assert.match(log, /^::warning::.*status/m);
});

test("a review without a verdict sets no status", (t) => {
  const { exitCode, statuses, comments } = publish(t, {});
  assert.notEqual(exitCode, 0);
  assert.deepEqual([statuses, comments], [[], []]);
});
