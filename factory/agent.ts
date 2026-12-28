import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { claudeCode, Output, run } from "@ai-hero/sandcastle";
import type { AgentProvider, SandboxProvider } from "@ai-hero/sandcastle";
import { claudeActivity, logLines } from "./agent-log.ts";
import { parseReview } from "./review.ts";
import type { Review } from "./review.ts";
import type { TaskSettings } from "./settings.ts";

/**
 * Claude Code with nothing but read access to its working directory.
 * `--restricted` ignores project settings, hooks and MCP servers and refuses
 * reads elsewhere, `/proc` included, where the credential is.
 */
function claudeReader(settings: TaskSettings, env: Record<string, string>): AgentProvider {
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
      "Read,Grep,Glob",
      "--disable-slash-commands",
      "--strict-mcp-config",
    ],
  });
}

/** `parseReview` in the Standard Schema shape Sandcastle takes. */
const reviewSchema = {
  "~standard": {
    version: 1 as const,
    vendor: "omnicost-factory",
    types: undefined as { input: unknown; output: Review } | undefined,
    validate: (value: unknown) => {
      try {
        return { value: parseReview(value) };
      } catch (error) {
        return { issues: [{ message: String(error) }] };
      }
    },
  },
};

/** Per agent: how to start it, and how to read what it does from its output. */
const readers = { "claude-code": { start: claudeReader, activity: claudeActivity } };

/** Fills `{{KEY}}` placeholders in one pass, so a value is never itself expanded. */
const fill = (template: string, values: Record<string, string>) =>
  template.replaceAll(/\{\{(\w+)\}\}/g, (_, key: string) => {
    const value = values[key];
    if (value === undefined) throw new Error(`The prompt has no value for {{${key}}}`);
    return value;
  });

export interface ReviewRun {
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

export async function runReview(options: ReviewRun): Promise<Review> {
  const { settings, repoDir, workspaceDir } = options;
  const reader = readers[settings.agent];
  const secrets = Object.values(options.agentEnv);
  const read = (path: string) => readFileSync(join(repoDir, path), "utf8");
  // Unguessable, so text planted in the PR can't pass for the agent's answer.
  const tag = `review-${randomBytes(8).toString("hex")}`;
  const result = await run({
    agent: reader.start(settings, options.agentEnv),
    sandbox: options.sandbox,
    cwd: workspaceDir,
    prompt: fill(read("factory/prompts/review.md"), {
      TAG: tag,
      RULES: read("AGENTS.md"),
      SCOPE: read("intent.md"),
      GLOSSARY: read("GLOSSARY.md"),
    }),
    output: Output.object({
      tag,
      schema: reviewSchema,
    }),
    logging: {
      type: "file",
      path: options.logFile,
      onAgentStreamEvent: (event) => {
        if (event.type !== "raw") return;
        for (const activity of reader.activity(event.line)) logLines(activity, secrets).forEach((line) => options.log(line));
      },
    },
    signal: AbortSignal.timeout(settings.timeoutMinutes * 60_000),
  });

  // A run cut off at its turn limit has not checked the whole diff.
  const stopReason = result.iterations.at(-1)?.stopReason;
  if (stopReason !== "exited") throw new Error(`The agent did not finish: ${stopReason}`);
  // The review is posted in public.
  const text = JSON.stringify(result.output);
  if (secrets.some((secret) => text.includes(secret))) {
    throw new Error("The agent's output contains its credential, so it was not kept");
  }
  return result.output;
}
