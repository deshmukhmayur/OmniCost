/** Step 2, with the agent's credential and no GitHub token: run the agent. */
import "./safe-errors.ts";
import { writeFileSync } from "node:fs";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { runReview } from "./agent.ts";
import { agentLogFile, env, repoDir, reviewFile, workspaceDir } from "./files.ts";
import { hardening } from "./sandbox.ts";
import { tasks } from "./settings.ts";

const review = await runReview({
  settings: tasks.review,
  sandbox: docker({ imageName: env("FACTORY_IMAGE"), ...hardening }),
  agentEnv: { CLAUDE_CODE_OAUTH_TOKEN: env("CLAUDE_CODE_OAUTH_TOKEN") },
  repoDir,
  workspaceDir,
  logFile: agentLogFile,
  log: console.log,
});
writeFileSync(reviewFile, JSON.stringify(review));
