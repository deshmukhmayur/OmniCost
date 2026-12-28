/** Step 4, with the GitHub token again: say what came of it and ask for the next review. */
import "./safe-errors.ts";
import { setTimeout } from "node:timers/promises";
import { env, readPrRef, readRework, runUrl } from "./files.ts";
import { comment, dispatch, ghJson } from "./github.ts";
import { handOver } from "./pr-state.ts";
import { needsHuman, renderRework } from "./rework-comment.ts";

const repo = env("GITHUB_REPOSITORY");
const { number, headSha } = readPrRef();
const end = readRework();
if (end.outcome === "ready") throw new Error("The commit was not pushed");

comment(repo, number, renderRework(end, runUrl()));
if (needsHuman(end)) handOver(repo, number);
if (end.outcome === "pushed") {
  // A review that still sees the old commit would skip it as already reviewed.
  for (let tries = 30; ghJson(["api", `repos/${repo}/pulls/${number}`]).head.sha === headSha; tries--) {
    if (tries === 0) throw new Error("GitHub still shows the PR without the pushed commit");
    await setTimeout(2000);
  }
  dispatch(repo, "factory-review.yml", number);
}
