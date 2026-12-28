import assert from "node:assert/strict";
import { test } from "node:test";
import { nextAction } from "./next-action.ts";
import type { PrState } from "./next-action.ts";

const trusted = ["maintainer"];
const headSha = "a".repeat(40);
const opened: PrState = {
  trigger: { type: "opened" },
  sender: "maintainer",
  author: "maintainer",
  isFork: false,
  isDraft: false,
  headSha,
  reviews: [],
};
const labelled: PrState = {
  ...opened,
  trigger: { type: "labeled", label: "review", labelledAt: "2026-12-28T10:00:00Z" },
};
const reviewedAt = (finishedAt: string, sha = headSha) => ({ reviews: [{ sha, finishedAt }] });
const before = "2026-12-28T09:59:00Z";
const after = "2026-12-28T10:01:00Z";

const triggers: Record<string, PrState> = {
  opened,
  "marked ready": { ...opened, trigger: { type: "ready_for_review" } },
  labelled,
};
for (const [name, state] of Object.entries(triggers)) {
  test(`${name}: the maintainer's own PR is reviewed`, () => {
    assert.deepEqual(nextAction(state, trusted), { action: "review" });
  });

  test(`${name}: a fork PR starts nothing, even from the maintainer`, () => {
    assert.equal(nextAction({ ...state, isFork: true }, trusted).action, "none");
  });

  test(`${name}: a stranger's PR starts nothing, even when the maintainer acts on it`, () => {
    assert.equal(nextAction({ ...state, author: "stranger" }, trusted).action, "none");
  });

  test(`${name}: a stranger starts nothing, even on the maintainer's PR`, () => {
    assert.equal(nextAction({ ...state, sender: "stranger" }, trusted).action, "none");
  });

  test(`${name}: an empty trust list trusts nobody`, () => {
    assert.equal(nextAction(state, []).action, "none");
  });

  test(`${name}: a new commit is reviewed after an older one was`, () => {
    const pushed = { ...state, ...reviewedAt(after, "b".repeat(40)) };
    assert.equal(nextAction(pushed, trusted).action, "review");
  });
}

test("a login that only resembles a trusted one is not trusted", () => {
  for (const author of ["maintainer2", "maintainer[bot]", "", "main"]) {
    assert.equal(nextAction({ ...labelled, author }, trusted).action, "none", author);
  }
});

test("another label starts nothing", () => {
  const trigger = { type: "labeled", label: "bug", labelledAt: before } as const;
  assert.equal(nextAction({ ...labelled, trigger }, trusted).action, "none");
});

test("any other event starts nothing", () => {
  assert.equal(nextAction({ ...opened, trigger: { type: "other", event: "synchronize" } }, trusted).action, "none");
});

test("a draft is left alone unless labelled", () => {
  assert.equal(nextAction({ ...opened, isDraft: true }, trusted).action, "none");
  assert.equal(nextAction({ ...labelled, isDraft: true }, trusted).action, "review");
});

test("an already reviewed commit is skipped when nobody asked", () => {
  const state: PrState = { ...opened, trigger: { type: "ready_for_review" }, ...reviewedAt(before) };
  assert.equal(nextAction(state, trusted).action, "skip");
});

test("a label added after the review finished gets another review", () => {
  assert.equal(nextAction({ ...labelled, ...reviewedAt(before) }, trusted).action, "review");
});

test("a label added while the review ran is skipped once that review finished", () => {
  assert.equal(nextAction({ ...labelled, ...reviewedAt(after) }, trusted).action, "skip");
});

test("a label whose time is unknown still gets its review", () => {
  const trigger = { type: "labeled", label: "review", labelledAt: null } as const;
  assert.equal(nextAction({ ...labelled, trigger, ...reviewedAt(after) }, trusted).action, "review");
});
