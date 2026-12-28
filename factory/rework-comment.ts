import { codeList, outputBlock, safe } from "./markdown.ts";
import type { DescriptionChange } from "./description.ts";
import type { ReworkResult } from "./rework.ts";

/** What came of a rework run, after its push if there was one. */
export type ReworkEnd =
  | Exclude<ReworkResult, { outcome: "ready" }>
  | { readonly outcome: "pushed"; readonly summary: string; readonly commit: string; readonly description: string | null }
  | { readonly outcome: "moved" }
  | { readonly outcome: "not-set-up" };

/** The ends where nothing more happens until the maintainer steps in. A moved branch means they already have. */
export const needsHuman = ({ outcome }: ReworkEnd): boolean => outcome !== "pushed" && outcome !== "moved";

const again = "Add the `review` label to start over.";
const handedOver = `This PR is now \`ready-for-human\`. ${again}`;

/** Tells the maintainer what became of the PR's description, if the agent wanted another. */
function descriptionNote(change: DescriptionChange | null): string[] {
  if (change === null) return [];
  if (!change.rewritten) {
    return [`> [!NOTE]\n> The agent wanted to update this PR's description to match its changes, but ${change.why} The next review may fail on it.`];
  }
  return [
    `> [!WARNING]\n> **The factory rewrote this PR's description** to match its changes, and the next review judges the PR by the new text. Check that it still says what you want. [The old text](${change.copyUrl}) is kept.`,
  ];
}

function report(end: ReworkEnd, change: DescriptionChange | null): string[] {
  switch (end.outcome) {
    case "pushed":
      return [
        "🔧 pushed",
        `Pushed ${end.commit}, which passes \`./scripts/gate.sh\`. Another review comes next.`,
        ...descriptionNote(change),
        "The agent's account, written before the gate ran:",
        safe(end.summary),
      ];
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
      return ["❌ no changes", "The agent changed none of the PR's files, so there is nothing to push. Its account:", safe(end.summary), handedOver];
  }
}

/** The PR comment about a rework run that finished. `change` is null if the description was to stay as it was. */
export function renderRework(end: ReworkEnd, runUrl: string, change: DescriptionChange | null = null): string {
  const [title, ...body] = report(end, change);
  return [`## Rework: ${title}`, ...body, `From [this run](${runUrl}).`].join("\n\n");
}

/** The PR comment for a rework run that ended without a result. */
export const renderReworkFailure = (runUrl: string): string =>
  [
    "## Rework: ⚠️ did not finish",
    `[This run](${runUrl}) crashed, timed out or was cancelled. Its log says why. If it pushed a commit, nobody has asked for a review of it. If a comment above keeps the old description, check which one the PR has now.`,
    again,
  ].join("\n\n");
