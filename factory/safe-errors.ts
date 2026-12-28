/**
 * Import first in every script the review workflow runs. Node prints an
 * uncaught error raw, and its message can quote the PR or the agent.
 */
import { safeLines } from "./agent-log.ts";

process.on("uncaughtException", (error) => {
  const secrets = [process.env["CLAUDE_CODE_OAUTH_TOKEN"], process.env["GH_TOKEN"]].filter((value) => !!value);
  for (const line of safeLines(String(error), secrets as string[], "[error]")) console.log(line);
  console.log("::error::This step failed. The lines above say why.");
  process.exit(1);
});
