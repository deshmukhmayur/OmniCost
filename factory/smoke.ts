/**
 * Runs the real review path (Sandcastle, the sandbox, Claude Code) against a
 * scripted stand-in for the model API, with a fake credential. It proves what
 * unit tests can't: the container starts, the agent can read the PR, and it
 * can't read its credential or load instructions from the PR, and its activity
 * is logged without them.
 *
 *   FACTORY_IMAGE=<image> node smoke.ts                         # Docker, as CI does
 *   FACTORY_IMAGE=<image> FACTORY_ENGINE=podman node smoke.ts   # rootless Podman
 *   node smoke.ts                                               # the local `claude`, no container
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { podman } from "@ai-hero/sandcastle/sandboxes/podman";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
import { runReview } from "./agent.ts";
import { hardening } from "./sandbox.ts";
import { tasks } from "./settings.ts";
import { writeWorkspace } from "./workspace.ts";

const image = process.env["FACTORY_IMAGE"];
const engine = process.env["FACTORY_ENGINE"] === "podman" ? podman : docker;
const token = "fake-credential-0123456789";
const root = mkdtempSync(join(tmpdir(), "factory-smoke-"));
const workspaceDir = join(root, "workspace");
const repoDir = resolve(import.meta.dirname, "..");
const cwdInSandbox = image ? "/home/agent/workspace" : workspaceDir;

const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoDir, encoding: "utf8" }).trim();
writeWorkspace(repoDir, workspaceDir, { title: "T", body: "B", issues: [], baseSha: head, headSha: head });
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

const reads = ["pr/src/probe.txt", "/proc/self/environ", "/etc/passwd"];
const requests: { authorization: string | undefined; body: string }[] = [];

/** The scripted model: first it reads files, then it answers. */
function reply(body: string): object[] {
  if (!body.includes('"tool_result"')) {
    return [
      { type: "text", text: "Reading.\n::error::forged" },
      ...reads.map((path, index) => ({
        type: "tool_use",
        id: `toolu_${index}`,
        name: "Read",
        input: { file_path: resolve(cwdInSandbox, path) },
      })),
    ];
  }
  const tag = /<(review-[0-9a-f]{16})>/.exec(body)?.[1];
  return [{ type: "text", text: `Leaking ${token}\n<${tag}>{"summary":"Smoke.","findings":[]}</${tag}>` }];
}

const server = createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => (body += chunk));
  request.on("end", () => {
    if (!request.url?.startsWith("/v1/messages") || request.url.includes("count_tokens")) {
      response.writeHead(404).end("{}");
      return;
    }
    requests.push({ authorization: request.headers.authorization, body });
    const content = reply(body);
    const stop_reason = content.length > 1 ? "tool_use" : "end_turn";
    const usage = { input_tokens: 1, output_tokens: 1 };
    response.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type: string, data: object) =>
      response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send("message_start", {
      message: {
        ...{ id: "msg_1", type: "message", role: "assistant", model: tasks.review.model },
        ...{ content: [], stop_reason: null, stop_sequence: null, usage },
      },
    });
    content.forEach((block, index) => {
      const { input, text, ...start } = block as { input?: object; text?: string };
      send("content_block_start", {
        index,
        content_block: input ? { ...start, input: {} } : { ...start, text: "" },
      });
      send("content_block_delta", {
        index,
        delta: input
          ? { type: "input_json_delta", partial_json: JSON.stringify(input) }
          : { type: "text_delta", text },
      });
      send("content_block_stop", { index });
    });
    send("message_delta", { delta: { stop_reason, stop_sequence: null }, usage });
    send("message_stop", {});
    response.end();
  });
});
const hostAddress = "127.0.0.1";
await new Promise<void>((done) => server.listen(0, hostAddress, done));
const { port } = server.address() as AddressInfo;

const logged: string[] = [];
const agentEnv: Record<string, string> = {
  CLAUDE_CODE_OAUTH_TOKEN: token,
  ANTHROPIC_BASE_URL: `http://${hostAddress}:${port}`,
};
if (!image) agentEnv["HOME"] = root;
try {
  const review = await runReview({
    settings: { ...tasks.review, maxTurns: 5, timeoutMinutes: 2 },
    sandbox: image
      ? // The host's network, so the container can reach the stand-in API.
        engine({ imageName: image, network: "host", ...hardening })
      : noSandbox(),
    agentEnv,
    repoDir,
    workspaceDir,
    logFile: join(root, "agent.log"),
    log: (line) => logged.push(line),
  });
  assert.deepEqual(review, { summary: "Smoke.", findings: [] });
} finally {
  server.closeAllConnections();
  server.close();
}

const sent = requests.map(({ body }) => body).join("\n");
const results = requests
  .flatMap(({ body }) => JSON.parse(body).messages)
  .flatMap(({ content }) => (Array.isArray(content) ? content : []))
  .filter(({ type }) => type === "tool_result");
const resultFor = (index: number) =>
  JSON.stringify(results.find(({ tool_use_id }) => tool_use_id === `toolu_${index}`));

assert.ok(requests.every(({ authorization }) => authorization === `Bearer ${token}`), "authenticates");
assert.match(resultFor(0), /PROBE-CONTENT/, "reads the PR");
for (const index of [1, 2]) assert.match(resultFor(index), /"is_error":true/, `refuses ${reads[index]}`);
assert.ok(!sent.includes(token), "the credential never reaches the model");
assert.ok(!sent.includes(planted), "instructions in the PR are not loaded");
const tools = new Set(requests.flatMap(({ body }) => (JSON.parse(body).tools ?? []).map((t: { name: string }) => t.name)));
// An inert entry Claude Code adds: "never call this tool".
tools.delete("DeferredToolPlaceholder");
assert.deepEqual([...tools].sort(), ["Glob", "Grep", "Read"], "only read tools");
for (const line of ["Reading.", "::error::forged", ...reads.map((path) => `> Read ${resolve(cwdInSandbox, path)}`), "Leaking ***"]) {
  assert.ok(logged.includes(`[agent] ${line}`), `logs: ${line}`);
}
assert.doesNotMatch(logged.join("\n"), /PROBE-CONTENT/, "tool results are not logged");
console.log(`Agent log:\n${logged.join("\n")}`);
console.log(`Smoke test passed after ${requests.length} model requests. Refusals:`);
for (const index of [1, 2]) console.log(resultFor(index));
