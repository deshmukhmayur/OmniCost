/**
 * Step 2, with the agent's credential and no GitHub token: let the agent edit,
 * run the gate on its edits and commit them, without pushing.
 */
import "./safe-errors.ts";
import { appendFileSync, writeFileSync } from "node:fs";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { safeLines } from "./agent-log.ts";
import { runFix } from "./agent.ts";
import { agentLogFile, env, gateDir, readPrRef, repoDir, reworkFile, runUrl, workspaceDir } from "./files.ts";
import { runGate } from "./gate.ts";
import { rework } from "./rework.ts";
import { hardening } from "./sandbox.ts";
import { gate, tasks } from "./settings.ts";

const image = env("FACTORY_IMAGE");
const agentEnv = { CLAUDE_CODE_OAUTH_TOKEN: env("CLAUDE_CODE_OAUTH_TOKEN") };
const secrets = Object.values(agentEnv);

const { headSha, description } = readPrRef();
const result = await rework({
  repoDir,
  workspaceDir,
  headSha,
  description,
  message: `Fix what the factory's review found\n\nRun: ${runUrl()}`,
  tries: gate.tries,
  secrets,
  runAgent: () =>
    runFix({
      settings: tasks.rework,
      sandbox: docker({ imageName: image, ...hardening }),
      agentEnv,
      repoDir,
      workspaceDir,
      logFile: agentLogFile,
      log: console.log,
    }),
  runGate: async (tree) => {
    console.log("Running the gate on the agent's edits.");
    const { timeoutMinutes } = gate;
    const outcome = await runGate({ engine: "docker", image, repoDir, tree, dir: gateDir, timeoutMinutes });
    if (outcome.passed) console.log("The gate passed.");
    else for (const line of safeLines(outcome.output, secrets, "[gate]")) console.log(line);
    return outcome;
  },
});
writeFileSync(reworkFile, JSON.stringify(result));
if (result.outcome === "ready") appendFileSync(env("GITHUB_OUTPUT"), "push=true\n");
