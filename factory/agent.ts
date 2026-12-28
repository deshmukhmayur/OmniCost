import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { claudeCode, Output, run } from "@ai-hero/sandcastle";
import type { AgentProvider, SandboxProvider } from "@ai-hero/sandcastle";
import { claudeActivity, logLines } from "./agent-log.ts";
import { parseReview } from "./review.ts";
import type { Review } from "./review.ts";
import { DESCRIPTION_FILE, parseFix } from "./rework.ts";
import type { Fix } from "./rework.ts";
import type { TaskSettings } from "./settings.ts";

/**
 * Claude Code with read access to its working directory, and nothing else
 * unless `editable` names paths in it, as permission rules do. `--restricted` ignores project
 * settings, hooks and MCP servers and refuses reads elsewhere, `/proc`
 * included, where the credential is.
 */
function claude(settings: TaskSettings, env: Record<string, string>, editable: readonly string[]): AgentProvider {
  return claudeCode(settings.model, {
    maxTurns: settings.maxTurns,
    permissionMode: "dontAsk",
    captureSessions: false,
    env: {
      ...env,
      CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    },
    extraArgs: [
      "--restricted",
      "--tools",
      editable.length === 0 ? "Read,Grep,Glob" : "Read,Grep,Glob,Edit,Write",
      // Covers every tool that edits. `dontAsk` refuses edits anywhere else.
      ...(editable.length === 0 ? [] : ["--allowedTools", editable.map((path) => `Edit(./${path})`).join(",")]),
      "--disable-slash-commands",
      "--strict-mcp-config",
    ],
  });
}

/** A parse function in the Standard Schema shape Sandcastle takes. */
const schemaFor = <T>(parse: (value: unknown) => T) => ({
  "~standard": {
    version: 1 as const,
    vendor: "omnicost-factory",
    types: undefined as { input: unknown; output: T } | undefined,
    validate: (value: unknown) => {
      try {
        return { value: parse(value) };
      } catch (error) {
        return { issues: [{ message: String(error) }] };
      }
    },
  },
});

/** Per agent: how to start it, and how to read what it does from its output. */
const agents = { "claude-code": { start: claude, activity: claudeActivity } };

/** Fills `{{KEY}}` placeholders in one pass, so a value is never itself expanded. */
const fill = (template: string, values: Record<string, string>) =>
  template.replaceAll(/\{\{(\w+)\}\}/g, (_, key: string) => {
    const value = values[key];
    if (value === undefined) throw new Error(`The prompt has no value for {{${key}}}`);
    return value;
  });

export interface AgentRun {
  readonly settings: TaskSettings;
  readonly sandbox: SandboxProvider;
  /** The only environment the agent gets: its own credential. */
  readonly agentEnv: Record<string, string>;
  /** The trusted checkout that the prompt and the rules come from. */
  readonly repoDir: string;
  readonly workspaceDir: string;
  readonly logFile: string;
  /** Takes the agent's activity as it happens, line by line, safe to print. */
  readonly log: (line: string) => void;
}

/** Reads a PR and reports what is wrong with it. */
export const runReview = (options: AgentRun): Promise<Review> =>
  runAgent(options, { prompt: "review.md", editable: [], parse: parseReview });

/** Edits the files under `pr/` to fix what a review found, and the copy of the description if that makes it wrong. */
export const runFix = (options: AgentRun): Promise<Fix> =>
  runAgent(options, { prompt: "rework.md", editable: ["pr/**", DESCRIPTION_FILE], parse: parseFix });

async function runAgent<T>(
  options: AgentRun,
  task: { readonly prompt: string; readonly editable: readonly string[]; readonly parse: (value: unknown) => T },
): Promise<T> {
  const { settings, repoDir, workspaceDir } = options;
  const agent = agents[settings.agent];
  const secrets = Object.values(options.agentEnv);
  const read = (path: string) => readFileSync(join(repoDir, path), "utf8");
  // Unguessable, so text planted in the PR can't pass for the agent's answer.
  const tag = `answer-${randomBytes(8).toString("hex")}`;
  const result = await run({
    agent: agent.start(settings, options.agentEnv, task.editable),
    sandbox: options.sandbox,
    cwd: workspaceDir,
    prompt: fill(read(`factory/prompts/${task.prompt}`), {
      TAG: tag,
      RULES: read("AGENTS.md"),
      SCOPE: read("intent.md"),
      GLOSSARY: read("GLOSSARY.md"),
    }),
    output: Output.object({ tag, schema: schemaFor(task.parse) }),
    logging: {
      type: "file",
      path: options.logFile,
      onAgentStreamEvent: (event) => {
        if (event.type !== "raw") return;
        for (const activity of agent.activity(event.line)) logLines(activity, secrets).forEach((line) => options.log(line));
      },
    },
    signal: AbortSignal.timeout(settings.timeoutMinutes * 60_000),
  });

  // A run cut off at its turn limit has not finished the task.
  const stopReason = result.iterations.at(-1)?.stopReason;
  if (stopReason !== "exited") throw new Error(`The agent did not finish: ${stopReason}`);
  // The answer is posted in public.
  const text = JSON.stringify(result.output);
  if (secrets.some((secret) => text.includes(secret))) {
    throw new Error("The agent's output contains its credential, so it was not kept");
  }
  return result.output;
}
