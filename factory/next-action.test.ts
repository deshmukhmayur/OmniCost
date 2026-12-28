import assert from "node:assert/strict";
import { test } from "node:test";
import { nextAction } from "./next-action.ts";

const trusted = ["maintainer"];
const labelled = {
  label: "review",
  labeller: "maintainer",
  author: "maintainer",
  isFork: false,
};

test("the maintainer labelling their own PR starts a review", () => {
  assert.deepEqual(nextAction(labelled, trusted), { action: "review" });
});

test("another label starts nothing", () => {
  assert.equal(nextAction({ ...labelled, label: "bug" }, trusted).action, "none");
});

test("a fork PR starts nothing, even from the maintainer", () => {
  assert.equal(nextAction({ ...labelled, isFork: true }, trusted).action, "none");
});

test("a stranger's PR starts nothing, even when the maintainer labels it", () => {
  assert.equal(nextAction({ ...labelled, author: "stranger" }, trusted).action, "none");
});

test("a stranger's label starts nothing, even on the maintainer's PR", () => {
  assert.equal(nextAction({ ...labelled, labeller: "stranger" }, trusted).action, "none");
});

test("an empty trust list trusts nobody", () => {
  assert.equal(nextAction(labelled, []).action, "none");
});

test("a login that only resembles a trusted one is not trusted", () => {
  for (const author of ["maintainer2", "maintainer[bot]", "", "main"]) {
    assert.equal(nextAction({ ...labelled, author }, trusted).action, "none", author);
  }
});
