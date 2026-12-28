import { execFileSync } from "node:child_process";

/** Runs `gh`, which reads its token from GH_TOKEN, and returns its output. */
export function gh(args: readonly string[], input?: string): string {
  return execFileSync("gh", args, { encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024 });
}

export const ghJson = (args: readonly string[]) => JSON.parse(gh(args));

/** Every item of a REST list, across all its pages. */
export const ghPages = (path: string): any[] =>
  ghJson(["api", "--paginate", "--slurp", `${path}?per_page=100`]).flat();

/** Starts one of the factory's workflows, as `main` has it, on a PR. */
export const dispatch = (repo: string, workflow: "factory-review.yml" | "factory-rework.yml", number: number) =>
  gh(["api", `repos/${repo}/actions/workflows/${workflow}/dispatches`, "-f", "ref=main", "-f", `inputs[pr]=${number}`]);

export const comment = (repo: string, number: number, body: string) =>
  gh(["pr", "comment", String(number), "--repo", repo, "--body-file", "-"], body);
