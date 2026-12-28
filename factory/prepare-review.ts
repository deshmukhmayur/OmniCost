/** Step 1, with the GitHub token: decide, take the label, gather the PR. */
import "./safe-errors.ts";
import { appendFileSync } from "node:fs";
import { env } from "./files.ts";
import { gatherPr } from "./gather.ts";
import { nextAction } from "./next-action.ts";
import { readPr, takeLabel } from "./pr-state.ts";
import { trustedLogins } from "./settings.ts";

const { repo, pr, state } = readPr("review");
const next = nextAction(state, trustedLogins);

// A skipped request is answered too, so its label goes as well.
if (next.action !== "none" && state.trigger.type === "labeled") takeLabel(repo, pr);

if (next.action === "review") {
  gatherPr(repo, pr);
  appendFileSync(env("GITHUB_OUTPUT"), "review=true\n");
} else {
  console.log(`::notice::No review started: ${"reason" in next ? next.reason : next.action}.`);
}
