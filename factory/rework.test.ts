import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DESCRIPTION_FILE, parseFix, rework } from "./rework.ts";
import type { Fix } from "./rework.ts";
import { writeSnapshot } from "./snapshot.ts";
import { scratchRepo, write } from "./scratch-repo.ts";

const files = { "src/a.rs": "bad\n", "src/b.rs": "b\n", "AGENTS.md": "rules\n", ".gitignore": "/target\n" };
const description = "Adds a.\r\n\r\nCloses #9";
const passes = async () => ({ passed: true, output: "" });

/** Runs rework on a small PR, with a stand-in agent that edits `pr/` directly. */
async function attempt(options: {
  edit: (prDir: string, turn: number, workspaceDir: string) => Partial<Fix> | void;
  gate?: (tree: string) => Promise<{ passed: boolean; output: string }>;
  repo?: ReturnType<typeof scratchRepo>;
}) {
  const repo = options.repo ?? scratchRepo(files);
  const workspaceDir = join(repo.root, "workspace");
  writeSnapshot(repo.repoDir, repo.headSha, join(workspaceDir, "pr"));
  writeFileSync(join(workspaceDir, DESCRIPTION_FILE), description);
  let turns = 0;
  const result = await rework({
    repoDir: repo.repoDir,
    workspaceDir,
    headSha: repo.headSha,
    description,
    message: "Fix it",
    tries: 3,
    secrets: ["the-credential"],
    runAgent: async () => {
      const fix = options.edit(join(workspaceDir, "pr"), ++turns, workspaceDir);
      return { summary: "Done.", deleted: [], ...fix };
    },
    runGate: options.gate ?? passes,
  });
  const changed = (commit: string) =>
    repo.git("diff", "--name-status", "--no-renames", repo.headSha, commit).replaceAll("\t", " ").split("\n");
  return { repo, result, turns, changed };
}

test("the agent's edits, new files and deletions become one commit on the PR's head", async () => {
  const { repo, result, changed } = await attempt({
    edit: (pr) => {
      write(pr, { "src/a.rs": "good\n", "src/new/c.rs": "c\n" });
      return { deleted: ["src/b.rs"] };
    },
  });
  assert.equal(result.outcome, "ready");
  assert.ok(result.outcome === "ready");
  assert.deepEqual(changed(result.commit), ["M src/a.rs", "D src/b.rs", "A src/new/c.rs"]);
  assert.equal(repo.git("show", `${result.commit}:src/a.rs`), "good");
  assert.equal(repo.git("rev-parse", `${result.commit}^`), repo.headSha);
  assert.equal(repo.git("log", "-1", "--format=%s|%an", result.commit), "Fix it|github-actions[bot]");
});

test("files the agent never saw stay as they were", async () => {
  const { repo, result } = await attempt({ edit: (pr) => write(pr, { "src/a.rs": "good\n" }) });
  assert.ok(result.outcome === "ready");
  assert.equal(repo.git("show", `${result.commit}:.gitignore`), "/target");
  assert.equal(repo.git("show", `${result.commit}:AGENTS.md`), "rules");
});

test("the gate judges exactly the tree that is committed, before it is committed", async () => {
  let judged = "";
  const { repo, result } = await attempt({
    edit: (pr) => write(pr, { "src/a.rs": "good\n" }),
    gate: async (tree) => ((judged = tree), { passed: true, output: "" }),
  });
  assert.ok(result.outcome === "ready");
  assert.equal(repo.git("rev-parse", `${result.commit}^{tree}`), judged);
});

test("nothing in the PR changes what is committed: attributes, filters, hooks or file modes", async () => {
  const repo = scratchRepo({ ...files, ".gitattributes": "* text eol=lf filter=evil ident\n", "run.sh": "x\n" });
  chmodSync(join(repo.repoDir, "run.sh"), 0o755);
  const headSha = repo.commit({});
  repo.git("config", "filter.evil.clean", "echo replaced");
  repo.git("config", "commit.gpgsign", "true");
  const { result } = await attempt({
    repo: { ...repo, headSha },
    edit: (pr) => write(pr, { "src/a.rs": "$Id: x$\r\n", "run.sh": "y\n" }),
  });
  assert.ok(result.outcome === "ready");
  assert.equal(repo.git("cat-file", "-p", `${result.commit}:src/a.rs`), "$Id: x$");
  assert.equal(repo.git("cat-file", "-s", `${result.commit}:src/a.rs`), "9");
  assert.match(repo.git("ls-tree", result.commit, "run.sh"), /^100755/);
});

test("a gate failure goes back to the agent, whose next try can fix it", async () => {
  let runs = 0;
  let seen = "";
  const { result, turns } = await attempt({
    edit: (pr, turn, workspaceDir) => {
      if (turn === 2) seen = readFileSync(join(workspaceDir, "gate-output.txt"), "utf8");
      write(pr, { "src/a.rs": `try ${turn}\n` });
    },
    gate: async () => (++runs === 1 ? { passed: false, output: "error: broken" } : { passed: true, output: "" }),
  });
  assert.equal(result.outcome, "ready");
  assert.equal(turns, 2);
  assert.match(seen, /error: broken/);
});

test("a gate that never passes stops after the last try and commits nothing", async () => {
  const { result, turns } = await attempt({
    edit: (pr, turn) => write(pr, { "src/a.rs": `try ${turn}\n` }),
    gate: async () => ({ passed: false, output: "error: broken" }),
  });
  assert.deepEqual(result, { outcome: "gate-failed", summary: "Done.", gateOutput: "error: broken" });
  assert.equal(turns, 3);
});

test("an agent that changes nothing is reported, and the gate is not run", async () => {
  const { result } = await attempt({ edit: () => {}, gate: () => assert.fail("the gate ran") });
  assert.equal(result.outcome, "unchanged");
});

test("changes to files that limit the factory or steer an agent are refused, and the gate is not run", async () => {
  for (const path of [
    ".github/workflows/ci.yml",
    "factory/settings.ts",
    "AGENTS.md",
    "CLAUDE.md",
    "agents.md",
    "intent.md",
    "GLOSSARY.md",
    "scripts/gate.sh",
    ".gitignore",
    "src/CLAUDE.md",
    ".claude/settings.json",
  ]) {
    const { result } = await attempt({
      edit: (pr) => write(pr, { "src/a.rs": "good\n", [path]: "looser\n" }),
      gate: () => assert.fail("the gate ran"),
    });
    assert.deepEqual(result, { outcome: "refused", summary: "Done.", paths: [path] });
  }
});

test("deleting a protected file is refused too", async () => {
  const repo = scratchRepo({ ...files, "GLOSSARY.md": "terms\n" });
  const { result } = await attempt({ repo, edit: () => ({ deleted: ["GLOSSARY.md"] }) });
  assert.equal(result.outcome, "refused");
});

test("a deletion can only name a file in the PR", async () => {
  const outside = "../../precious";
  const { repo, result } = await attempt({
    edit: (pr) => {
      writeFileSync(join(pr, outside), "x");
      return { deleted: [outside, "/etc/passwd", "src", ""] };
    },
  });
  assert.equal(result.outcome, "unchanged");
  assert.ok(existsSync(join(repo.root, "precious")));
});

test("a symlink among the edits stops the run, so nothing outside is read into the commit", async () => {
  await assert.rejects(attempt({ edit: (pr) => symlinkSync("/etc/passwd", join(pr, "src/link")) }), /src\/link/);
  await assert.rejects(attempt({ edit: (pr) => symlinkSync("/etc", join(pr, "etc")) }), /etc/);
});

test("replacing a symlink of the PR makes an ordinary file, not a link to what the agent wrote", async () => {
  const repo = scratchRepo(files, { "docs.txt": "src/b.rs" });
  const { result } = await attempt({ repo, edit: (pr) => write(pr, { "docs.txt": "/etc/passwd" }) });
  assert.ok(result.outcome === "ready");
  assert.match(repo.git("ls-tree", result.commit, "docs.txt"), /^100644/);
});

test("an edit that contains the agent's credential stops the run", async () => {
  await assert.rejects(attempt({ edit: (pr) => write(pr, { "src/a.rs": "// the-credential\n" }) }), /credential/);
});

test("the agent's answer must be a summary and a list of paths", () => {
  assert.deepEqual(parseFix({ summary: "x", deleted: ["a"] }), { summary: "x", deleted: ["a"] });
  for (const bad of [null, {}, { summary: "x" }, { summary: "", deleted: [] }, { summary: "x", deleted: [1] }]) {
    assert.throws(() => parseFix(bad), JSON.stringify(bad));
  }
});

/** An edit that fixes the code and rewrites the description. */
const describe = (text: string) => (pr: string, turn: number, workspaceDir: string) => {
  write(pr, { "src/a.rs": `try ${turn}\n` });
  if (turn === 1) writeFileSync(join(workspaceDir, DESCRIPTION_FILE), text);
};

test("a new description goes with the commit, even if a later try got it past the gate", async () => {
  let runs = 0;
  const { result } = await attempt({
    edit: describe("Adds b.\n\nCloses #9\n"),
    gate: async () => ({ passed: ++runs === 2, output: "" }),
  });
  assert.ok(result.outcome === "ready");
  assert.equal(result.description, "Adds b.\n\nCloses #9");
});

test("a description the agent left alone is not proposed", async () => {
  const { result } = await attempt({ edit: (pr) => write(pr, { "src/a.rs": "good\n" }) });
  assert.ok(result.outcome === "ready");
  assert.equal(result.description, null);
});

test("without a commit there is no new description", async () => {
  const failing = await attempt({ edit: describe("New."), gate: async () => ({ passed: false, output: "" }) });
  const refused = await attempt({
    edit: (pr, turn, dir) => (describe("New.")(pr, turn, dir), write(pr, { "AGENTS.md": "looser\n" })),
  });
  const unchanged = await attempt({ edit: (_, __, dir) => writeFileSync(join(dir, DESCRIPTION_FILE), "New.") });
  assert.deepEqual([failing, refused, unchanged].map(({ result }) => result.outcome), ["gate-failed", "refused", "unchanged"]);
  for (const { result } of [failing, refused, unchanged]) assert.ok(!("description" in result));
});

test("a description that contains the agent's credential stops the run, even split by an invisible character", async () => {
  for (const text of ["the-credential", "the-\u200bcredential"]) {
    await assert.rejects(attempt({ edit: describe(text) }), /credential/);
  }
});
