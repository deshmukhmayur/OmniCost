import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { writeSnapshot } from "./snapshot.ts";

function snapshotOf(files: Record<string, string>, links: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), "factory-snapshot-"));
  const repo = join(root, "repo");
  mkdirSync(repo);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-q");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  for (const [path, target] of Object.entries(links)) symlinkSync(target, join(repo, path));
  git("add", "-Af");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "x");
  const out = join(root, "out");
  const omitted = writeSnapshot(repo, git("rev-parse", "HEAD").trim(), out);
  return { out, omitted };
}

test("ordinary files keep their path and content", () => {
  const { out, omitted } = snapshotOf({ "src/main.rs": "fn main() {}\n", "a b.txt": "₹" });
  assert.equal(readFileSync(join(out, "src/main.rs"), "utf8"), "fn main() {}\n");
  assert.equal(readFileSync(join(out, "a b.txt"), "utf8"), "₹");
  assert.deepEqual(omitted, []);
});

test("files an agent CLI would load as instructions or config are left out, at any depth", () => {
  const planted = [
    "CLAUDE.md",
    "AGENTS.md",
    "src/CLAUDE.md",
    "src/claude.local.md",
    "src/AGENTS.override.md",
    ".mcp.json",
    ".claude/settings.json",
    "src/.claude/skills/x/SKILL.md",
    ".agents/skills/x/SKILL.md",
    ".codex/config.toml",
    ".sandcastle/.env",
  ];
  const { out, omitted } = snapshotOf(Object.fromEntries(planted.map((path) => [path, "x"])));
  for (const path of planted) assert.equal(existsSync(join(out, path)), false, path);
  assert.deepEqual([...omitted].sort(), [...planted].sort());
});

test("ignore files are left out, since they would hide code from the agent's search", () => {
  const { omitted } = snapshotOf({ ".gitignore": "*", "src/.ignore": "*", ".rgignore": "*" });
  assert.equal(omitted.length, 3);
});

test("git attributes cannot hide a file", () => {
  const { out } = snapshotOf({ ".gitattributes": "evil.rs export-ignore", "evil.rs": "x" });
  assert.equal(existsSync(join(out, "evil.rs")), true);
});

test("symlinks are left out, so none can point outside the snapshot", () => {
  const { out, omitted } = snapshotOf({ "a.txt": "a" }, { environ: "/proc/self/environ" });
  assert.equal(existsSync(join(out, "environ")), false);
  assert.deepEqual(omitted, ["environ"]);
});
