/**
 * Import first in every script the factory's workflows run. Node prints an
 * uncaught error raw, and its message can quote the PR or the agent.
 */
import { safeLines } from "./agent-log.ts";

/** Prints an error so that it can't leak a credential or command the runner. */
export function logError(error: unknown): void {
  const secrets = ["CLAUDE_CODE_OAUTH_TOKEN", "GH_TOKEN", "APP_TOKEN"].map((name) => process.env[name]).filter((value) => !!value);
  for (const line of safeLines(String(error), secrets as string[], "[error]")) console.log(line);
}

process.on("uncaughtException", (error) => {
  logError(error);
  console.log("::error::This step failed. The lines above say why.");
  process.exit(1);
});
