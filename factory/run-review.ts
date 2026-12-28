/** Step 2, with the agent's credential and no GitHub token: run the agent. */
import { writeFileSync } from "node:fs";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { runReview } from "./agent.ts";
import { safeLines } from "./agent-log.ts";
import { agentLogFile, env, repoDir, reviewFile, workspaceDir } from "./files.ts";
import { hardening } from "./sandbox.ts";
import { tasks } from "./settings.ts";

const agentEnv = { CLAUDE_CODE_OAUTH_TOKEN: env("CLAUDE_CODE_OAUTH_TOKEN") };
try {
  const review = await runReview({
    settings: tasks.review,
    sandbox: docker({ imageName: env("FACTORY_IMAGE"), ...hardening }),
    agentEnv,
    repoDir,
    workspaceDir,
    logFile: agentLogFile,
    log: console.log,
  });
  writeFileSync(reviewFile, JSON.stringify(review));
} catch (error) {
  // Not rethrown: Node would print it raw, and it can quote the agent's output.
  for (const line of safeLines(String(error), Object.values(agentEnv))) console.log(line);
  console.log("::error::The review did not finish. The lines above say why.");
  process.exit(1);
}
