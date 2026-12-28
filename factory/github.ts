import { execFileSync } from "node:child_process";

/** Runs `gh`, which reads its token from GH_TOKEN, and returns its output. */
export function gh(args: readonly string[], input?: string): string {
  return execFileSync("gh", args, { encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024 });
}

export const ghJson = (args: readonly string[]) => JSON.parse(gh(args));

/** Every item of a REST list, across all its pages. */
export const ghPages = (path: string): any[] =>
  ghJson(["api", "--paginate", "--slurp", `${path}?per_page=100`]).flat();

export const comment = (repo: string, number: number, body: string) =>
  gh(["pr", "comment", String(number), "--repo", repo, "--body-file", "-"], body);
