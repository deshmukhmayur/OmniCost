import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { pushCommit } from "./push.ts";
import { scratchRepo } from "./scratch-repo.ts";

/** A PR branch on a remote, and a commit made on top of its head. */
function setup() {
  const repo = scratchRepo({ "a.txt": "0\n" });
  const older = repo.headSha;
  const expected = repo.commit({ "a.txt": "1\n" });
  const commit = repo.commit({ "a.txt": "2\n" });
  repo.git("branch", "elsewhere", expected);
  repo.git("checkout", "-q", "elsewhere");
  const theirs = repo.commit({ "b.txt": "theirs\n" });
  const remote = join(repo.root, "remote.git");
  repo.git("init", "-q", "--bare", remote);
  const remoteIs = (sha: string) => repo.git("push", "-q", "-f", remote, `${sha}:refs/heads/feat/x`);
  remoteIs(expected);
  const remoteHead = () => repo.git("ls-remote", remote, "refs/heads/feat/x").split("\t")[0];
  const push = () => pushCommit({ repoDir: repo.repoDir, remote, branch: "feat/x", expected, commit, token: "t" });
  return { repo, remote, older, theirs, commit, remoteIs, remoteHead, push };
}

test("the commit lands on the PR's branch", () => {
  const { push, remoteHead, commit } = setup();
  assert.equal(push(), "pushed");
  assert.equal(remoteHead(), commit);
});

test("nothing is pushed over someone else's commit", () => {
  const { push, remoteIs, remoteHead, theirs } = setup();
  remoteIs(theirs);
  assert.equal(push(), "moved");
  assert.equal(remoteHead(), theirs);
});

test("nothing is pushed when the branch was wound back, though git alone would accept it", () => {
  const { push, remoteIs, remoteHead, older } = setup();
  remoteIs(older);
  assert.equal(push(), "moved");
  assert.equal(remoteHead(), older);
});

test("a deleted branch is not brought back", () => {
  const { repo, remote, push, remoteHead } = setup();
  repo.git("push", "-q", remote, ":refs/heads/feat/x");
  assert.equal(push(), "moved");
  assert.equal(remoteHead(), "");
});

test("any other failure is an error, not a moved branch", () => {
  const { repo, push, remote } = setup();
  repo.git("config", "--file", join(remote, "config"), "receive.unpackLimit", "1");
  repo.git("config", "--file", join(remote, "config"), "receive.maxInputSize", "1");
  assert.throws(push);
});
