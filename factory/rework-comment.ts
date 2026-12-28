import { codeList, outputBlock, safe } from "./markdown.ts";
import type { ReworkResult } from "./rework.ts";

/** What came of a rework run, after its push if there was one. */
export type ReworkEnd =
  | Exclude<ReworkResult, { outcome: "ready" }>
  | { readonly outcome: "pushed"; readonly summary: string; readonly commit: string }
  | { readonly outcome: "moved" }
  | { readonly outcome: "not-set-up" };

/** The ends where nothing more happens until the maintainer steps in. A moved branch means they already have. */
export const needsHuman = ({ outcome }: ReworkEnd): boolean => outcome !== "pushed" && outcome !== "moved";

const again = "Add the `review` label to start over.";
const handedOver = `This PR is now \`ready-for-human\`. ${again}`;

function report(end: ReworkEnd): string[] {
  switch (end.outcome) {
    case "pushed":
      return ["🔧 pushed", `Pushed ${end.commit}. Another review comes next.`, safe(end.summary)];
    case "moved":
      return ["⏹️ stopped", `The branch changed while this ran, so nothing was pushed. ${again}`];
    case "not-set-up":
      return [
        "⚠️ not set up",
        "Nothing was changed. Rework needs a GitHub App to push with, and `FACTORY_APP_CLIENT_ID` (variable) or `FACTORY_APP_PRIVATE_KEY` (secret) is missing. Run `./scripts/setup-factory-rework.sh` to create them.",
        handedOver,
      ];
    case "gate-failed":
      return [
        "❌ the gate does not pass",
        "The agent's changes still failed `./scripts/gate.sh` after its last try, so nothing was pushed.",
        "The agent's account:",
        safe(end.summary),
        "The end of the gate's output:",
        outputBlock(end.gateOutput),
        handedOver,
      ];
    case "refused":
      return [
        "❌ refused",
        `Nothing was pushed, because the agent changed files it may not change: ${codeList(end.paths)}. If the findings need those changes, make them yourself.`,
        handedOver,
      ];
    case "unchanged":
      return ["❌ no changes", "The agent changed nothing, so there is nothing to push. Its account:", safe(end.summary), handedOver];
  }
}

/** The PR comment about a rework run that finished. */
export function renderRework(end: ReworkEnd, runUrl: string): string {
  const [title, ...body] = report(end);
  return [`## Rework: ${title}`, ...body, `From [this run](${runUrl}).`].join("\n\n");
}

/** The PR comment for a rework run that ended without a result. */
export const renderReworkFailure = (runUrl: string): string =>
  [
    "## Rework: ⚠️ did not finish",
    `[This run](${runUrl}) crashed, timed out or was cancelled. Its log says why. If it pushed a commit, nobody has asked for a review of it.`,
    again,
  ].join("\n\n");
