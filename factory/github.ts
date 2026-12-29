import { execFileSync } from "node:child_process";

/** Runs `gh`, which reads its token from GH_TOKEN, and returns its output. */
export function gh(args: readonly string[], input?: string, timeout?: number): string {
  return execFileSync("gh", args, { encoding: "utf8", input, timeout, maxBuffer: 64 * 1024 * 1024 });
}

export const ghJson = (args: readonly string[], input?: string) => JSON.parse(gh(args, input));

/** Every item of a REST list, across all its pages. */
export const ghPages = (path: string): any[] =>
  ghJson(["api", "--paginate", "--slurp", `${path}?per_page=100`]).flat();

/** The issues that GitHub closes when the PR merges, in any repository. */
export function closingIssues(repo: string, number: number): { readonly repo: string; readonly number: number }[] {
  const { closingIssuesReferences } = ghJson(["pr", "view", String(number), "--repo", repo, "--json", "closingIssuesReferences"]);
  return closingIssuesReferences.map((issue: any) => ({
    repo: `${issue.repository.owner.login}/${issue.repository.name}`,
    number: issue.number,
  }));
}

/** Starts one of the factory's workflows, as `main` has it, on a PR. */
export const dispatch = (repo: string, workflow: "factory-review.yml" | "factory-rework.yml", number: number) =>
  gh(["api", `repos/${repo}/actions/workflows/${workflow}/dispatches`, "-f", "ref=main", "-f", `inputs[pr]=${number}`]);

/** Comments on a PR and returns the comment's URL. */
export const comment = (repo: string, number: number, body: string) =>
  gh(["pr", "comment", String(number), "--repo", repo, "--body-file", "-"], body);

/** A commit status, with the fields GitHub's API takes. */
export interface CommitStatus {
  readonly state: "success" | "failure";
  readonly context: string;
  readonly description: string;
  readonly target_url: string;
}

/** Sets a status on a commit. Gives up after 30 seconds, so that it can't hold up what follows. */
export const setStatus = (repo: string, sha: string, status: CommitStatus) =>
  gh(["api", `repos/${repo}/statuses/${sha}`, ...Object.entries(status).flatMap(([key, value]) => ["-f", `${key}=${value}`])], undefined, 30_000);
