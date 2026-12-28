/** Step 3, with the GitHub token again: post the verdict. */
import { env, readContext, readReview } from "./files.ts";
import { gh } from "./github.ts";
import { renderComment } from "./review.ts";

const repo = env("GITHUB_REPOSITORY");
const { number, headSha } = readContext();
const comment = renderComment(readReview(), { repo, sha: headSha });
gh(["pr", "comment", String(number), "--repo", repo, "--body-file", "-"], comment);
