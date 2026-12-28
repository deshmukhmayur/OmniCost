/** Step 3, with the GitHub token again: post the verdict. */
import "./safe-errors.ts";
import { env, readPrRef, readReview, runUrl } from "./files.ts";
import { comment } from "./github.ts";
import { renderComment } from "./review.ts";

const repo = env("GITHUB_REPOSITORY");
const { number, headSha, factoryPaths } = readPrRef();
comment(repo, number, renderComment(readReview(), { repo, sha: headSha, runUrl: runUrl(), factoryPaths }));
