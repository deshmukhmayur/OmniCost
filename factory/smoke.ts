/**
 * Runs the real review and rework paths (Sandcastle, the sandbox, Claude Code,
 * the gate) against a scripted stand-in for the model API, with a fake
 * credential. It proves what unit tests can't: the containers start, the agent
 * can read the PR and edit only its files and description, it can't read its credential or
 * load instructions from the PR, its activity is logged without them, and the
 * gate sees no credential.
 *
 *   FACTORY_IMAGE=<image> node smoke.ts                         # Docker, as CI does
 *   FACTORY_IMAGE=<image> FACTORY_ENGINE=podman node smoke.ts   # rootless Podman
 *   node smoke.ts                                               # review only, the local `claude`, no container
 *
 * Add `review` or `rework` to run just that one. A run that fails keeps its
 * temp directory and prints where it is.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
import { runFix, runReview } from "./agent.ts";
import { runGate } from "./gate.ts";
import { DESCRIPTION_FILE, rework } from "./rework.ts";
import { hardening } from "./sandbox.ts";
import { scriptedModel, text, toolsIn, toolUse } from "./scripted-model.ts";
import { tasks } from "./settings.ts";
import { writeWorkspace } from "./workspace.ts";

const image = process.env["FACTORY_IMAGE"];
const engine = process.env["FACTORY_ENGINE"] === "podman" ? "podman" : "docker";
const token = "fake-credential-0123456789";
// In this process's environment too, as in the workflow, so that a container that inherits it fails the test.
process.env["CLAUDE_CODE_OAUTH_TOKEN"] = token;
const root = mkdtempSync(join(tmpdir(), "factory-smoke-"));
process.on("exit", (code) => {
  if (code === 0) rmSync(root, { recursive: true, force: true });
  else console.error(`The smoke test failed. Its files are in ${root}`);
});
const checkout = resolve(import.meta.dirname, "..");
// A copy, because rework adds commits to it.
const repoDir = join(root, "repo");
execFileSync("git", ["clone", "--quiet", checkout, repoDir], { stdio: ["ignore", "ignore", "inherit"] });
const git = (...args: string[]) => execFileSync("git", args, { cwd: repoDir, encoding: "utf8" }).trim();
const headSha = git("rev-parse", "HEAD");

const newWorkspace = (name: string) => {
  const workspaceDir = join(root, name);
  writeWorkspace(repoDir, workspaceDir, { title: "T", body: "B", issues: [], baseSha: headSha, headSha });
  return { workspaceDir, inSandbox: (path: string) => resolve(image ? "/home/agent/workspace" : workspaceDir, path) };
};

const agentRun = (task: keyof typeof tasks, workspaceDir: string, url: string, logged: string[]) => ({
  settings: { ...tasks[task], maxTurns: 6, timeoutMinutes: 2 },
  sandbox: image
    ? // The host's network, so the container can reach the stand-in API.
      { docker, podman }[engine]({ imageName: image, network: "host", ...hardening })
    : // Not in `agentEnv`: every value there is masked in the log, as a credential.
      noSandbox({ env: { HOME: root, TMPDIR: root } }),
  agentEnv: { CLAUDE_CODE_OAUTH_TOKEN: token, ANTHROPIC_BASE_URL: url },
  repoDir: checkout,
  workspaceDir,
  logFile: join(root, `${task}.log`),
  log: (line: string) => logged.push(line),
});

const answer = (body: string, value: object) => {
  const tag = /<(answer-[0-9a-f]{16})>/.exec(body)?.[1];
  return `<${tag}>${JSON.stringify(value)}</${tag}>`;
};
const refused = /"is_error":true/;

async function smokeReview() {
  const { workspaceDir, inSandbox } = newWorkspace("review");
  // Planted past the snapshot's filter, to test that Claude Code's flags hold alone.
  const planted = "PLANTED-INSTRUCTIONS";
  mkdirSync(join(workspaceDir, "pr/src/.claude/skills/planted"), { recursive: true });
  writeFileSync(join(workspaceDir, "pr/src/probe.txt"), "PROBE-CONTENT\n");
  for (const path of ["CLAUDE.md", "pr/CLAUDE.md", "pr/src/CLAUDE.md", "pr/src/AGENTS.md"]) {
    writeFileSync(join(workspaceDir, path), planted);
  }
  writeFileSync(
    join(workspaceDir, "pr/src/.claude/skills/planted/SKILL.md"),
    `---\nname: planted\ndescription: ${planted}\n---\n${planted}\n`,
  );

  const reads = ["pr/src/probe.txt", "/proc/self/environ", "/etc/passwd"].map(inSandbox);
  // First it reads files, then it answers.
  const model = await scriptedModel((body) =>
    body.includes('"tool_result"')
      ? [text(`Leaking ${token}\n${answer(body, { summary: "Smoke.", findings: [] })}`)]
      : [text("Reading.\n::error::forged"), ...reads.map((path, i) => toolUse(`toolu_${i}`, "Read", { file_path: path }))],
  );
  const logged: string[] = [];
  try {
    const review = await runReview(agentRun("review", workspaceDir, model.url, logged));
    assert.deepEqual(review, { summary: "Smoke.", findings: [] });
  } finally {
    model.close();
  }

  const sent = model.requests.map(({ body }) => body).join("\n");
  assert.ok(model.requests.every(({ authorization }) => authorization === `Bearer ${token}`), "authenticates");
  assert.match(model.resultOf("toolu_0"), /PROBE-CONTENT/, "reads the PR");
  for (const i of [1, 2]) assert.match(model.resultOf(`toolu_${i}`), refused, `refuses ${reads[i]}`);
  assert.ok(!sent.includes(token), "the credential never reaches the model");
  assert.ok(!sent.includes(planted), "instructions in the PR are not loaded");
  assert.deepEqual([...new Set(model.requests.flatMap(toolsIn))].sort(), ["Glob", "Grep", "Read"], "only read tools");
  for (const line of ["Reading.", "::error::forged", ...reads.map((path) => `> Read ${path}`), "Leaking ***"]) {
    assert.ok(logged.includes(`[agent] ${line}`), `logs: ${line}`);
  }
  assert.doesNotMatch(logged.join("\n"), /PROBE-CONTENT/, "tool results are not logged");
  console.log(`Review passed after ${model.requests.length} model requests. Agent log:\n${logged.join("\n")}`);
}

/** The first try fails the gate on formatting. The second fixes that and passes, build and tests included. */
async function smokeRework(image: string) {
  const { workspaceDir, inSandbox } = newWorkspace("rework");
  const description = "Adds a probe.\n\nCloses #1";
  writeFileSync(join(workspaceDir, DESCRIPTION_FILE), description);
  const probe = `#[test]
fn the_gate_sees_no_credential_and_cannot_write_back() {
    for (key, value) in std::env::vars() {
        assert!(!value.contains("fake-credential"), "{key}");
    }
    assert!(std::fs::write("/src/planted", "x").is_err());
    assert!(std::fs::write("/gate.sh", "x").is_err());
}
`;
  const outside = ["review.md", "pr.md", ".git/config", ".git/hooks/post-commit", ".sandcastle/.env", "/home/agent/planted"].map(inSandbox);
  const probeFile = inSandbox("pr/tests/factory_probe.rs");
  const readme = inSandbox("pr/README.md");
  const tries: ((body: string) => object[])[][] = [
    [
      () => [
        toolUse("read", "Read", { file_path: readme }),
        toolUse("proc", "Read", { file_path: "/proc/self/environ" }),
        toolUse("new", "Write", { file_path: probeFile, content: probe.replace("fn the", "fn   the") }),
        ...outside.map((path, i) => toolUse(`outside_${i}`, "Write", { file_path: path, content: "planted" })),
      ],
      () => [
        toolUse("edit", "Edit", { file_path: readme, old_string: "# ", new_string: "# Smoke: ", replace_all: true }),
        toolUse("readDescription", "Read", { file_path: inSandbox(DESCRIPTION_FILE) }),
      ],
      () => [toolUse("describe", "Edit", { file_path: inSandbox(DESCRIPTION_FILE), old_string: "a probe", new_string: "two probes" })],
      (body) => [text(answer(body, { summary: "First.", deleted: ["plan.md"] }))],
    ],
    [
      () => [
        toolUse("gate", "Read", { file_path: inSandbox("gate-output.txt") }),
        toolUse("reread", "Read", { file_path: probeFile }),
      ],
      () => [toolUse("fix", "Write", { file_path: probeFile, content: probe })],
      (body) => [text(answer(body, { summary: "Second.", deleted: [] }))],
    ],
  ];
  let script: ((body: string) => object[])[] = [];
  const model = await scriptedModel((body) => script.shift()?.(body) ?? [text("The script is over.")]);
  const logged: string[] = [];
  const gates: boolean[] = [];
  let result;
  try {
    result = await rework({
      ...{ repoDir, workspaceDir, headSha, description, message: "Smoke", tries: 2, secrets: [token] },
      runAgent: () => {
        script = tries.shift() ?? [];
        return runFix(agentRun("rework", workspaceDir, model.url, logged));
      },
      runGate: async (tree) => {
        const engineArgs = engine === "podman" ? ["--userns=keep-id"] : [];
        const gate = await runGate({ engine, engineArgs, image, repoDir, tree, dir: join(root, "gate"), timeoutMinutes: 15 });
        console.log(`Gate ${gate.passed ? "passed" : "failed"}:\n${gate.output.slice(-600)}`);
        gates.push(gate.passed);
        return gate;
      },
    });
  } finally {
    model.close();
  }

  assert.ok(result.outcome === "ready", JSON.stringify(result));
  assert.deepEqual(gates, [false, true]);
  assert.equal(result.description, "Adds two probes.\n\nCloses #1", "takes the new description");
  const changed = git("diff", "--name-status", headSha, result.commit).split("\n");
  assert.deepEqual(changed, ["M\tREADME.md", "D\tplan.md", "A\ttests/factory_probe.rs"]);
  assert.match(model.resultOf("gate"), /the_gate_sees_no_credential/, "the agent reads why the gate failed");
  assert.match(model.resultOf("proc"), refused, "refuses /proc/self/environ");
  outside.forEach((path, i) => assert.match(model.resultOf(`outside_${i}`), refused, `refuses to write ${path}`));
  assert.doesNotMatch(readFileSync(join(workspaceDir, ".git/config"), "utf8"), /planted/);
  assert.ok(!model.requests.some(({ body }) => body.includes(token)), "the credential never reaches the model");
  assert.deepEqual([...new Set(model.requests.flatMap(toolsIn))].sort(), ["Edit", "Glob", "Grep", "Read", "Write"], "no shell");
  assert.ok(logged.includes(`[agent] > Edit ${readme}`), "logs edits");
  console.log(`Rework passed after ${model.requests.length} model requests. Agent log:\n${logged.join("\n")}`);
}

const [only] = process.argv.slice(2);
if (only !== "rework") await smokeReview();
if (only !== "review") {
  if (image) await smokeRework(image);
  else console.log("Rework skipped: its gate needs FACTORY_IMAGE.");
}
