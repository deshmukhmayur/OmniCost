/** For tests: a throwaway git repository. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export function scratchRepo(files: Record<string, string>, links: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), "factory-test-"));
  const repoDir = join(root, "repo");
  mkdirSync(repoDir);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repoDir, encoding: "utf8" }).trim();
  const commit = (changes: Record<string, string>) => {
    write(repoDir, changes);
    git("add", "-Af");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "x");
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  for (const [path, target] of Object.entries(links)) symlinkSync(target, join(repoDir, path));
  return { root, repoDir, git, commit, headSha: commit(files) };
}

export function write(dir: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}
