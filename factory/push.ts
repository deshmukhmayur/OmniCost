import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Pushes `commit`, a child of `expected`, unless the branch is no longer at
 * `expected`. Without force git refuses to drop commits, but it would still
 * push to a branch that was wound back or deleted. The hook closes that gap
 * without a race: git tells it where the branch is on the connection it then
 * pushes on, and the server refuses if the branch moves after that.
 */
export function pushCommit(options: {
  readonly repoDir: string;
  readonly remote: string;
  readonly branch: string;
  readonly expected: string;
  readonly commit: string;
  /** Sent to `remote` only, and kept out of the command line. */
  readonly token: string;
}): "pushed" | "moved" {
  const { repoDir, remote, expected, commit } = options;
  const ref = `refs/heads/${options.branch}`;
  const credentials = Buffer.from(`x-access-token:${options.token}`).toString("base64");
  const env = {
    ...process.env,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `http.${remote}.extraHeader`,
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${credentials}`,
    GIT_TERMINAL_PROMPT: "0",
    EXPECTED: expected,
  };
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repoDir, encoding: "utf8", env, stdio: "pipe" });
  const hooks = mkdtempSync(join(tmpdir(), "factory-hooks-"));
  try {
    const check = '#!/bin/sh\nread -r _ _ _ remote_sha && [ "$remote_sha" = "$EXPECTED" ]\n';
    writeFileSync(join(hooks, "pre-push"), check, { mode: 0o755 });
    git("-c", `core.hooksPath=${hooks}`, "push", "--quiet", "--no-follow-tags", remote, `${commit}:${ref}`);
    return "pushed";
  } catch (error) {
    if (git("ls-remote", remote, ref).split("\t")[0] === expected) throw error;
    return "moved";
  } finally {
    rmSync(hooks, { recursive: true, force: true });
  }
}
