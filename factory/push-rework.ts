/** Step 3, with the App's token and nothing else: push the commit. */
import "./safe-errors.ts";
import { writeFileSync } from "node:fs";
import { env, readPrRef, readRework, repoDir, reworkFile } from "./files.ts";
import { pushCommit } from "./push.ts";
import type { ReworkEnd } from "./rework-comment.ts";

const result = readRework();
if (result.outcome !== "ready") throw new Error(`There is no commit to push: ${result.outcome}`);
const { headSha, headRef } = readPrRef();
const { summary, commit, description } = result;
const outcome = pushCommit({
  repoDir,
  remote: `${env("GITHUB_SERVER_URL")}/${env("GITHUB_REPOSITORY")}.git`,
  branch: headRef,
  expected: headSha,
  commit,
  token: env("APP_TOKEN"),
});
const end: ReworkEnd = outcome === "pushed" ? { outcome, summary, commit, description } : { outcome };
writeFileSync(reworkFile, JSON.stringify(end));
