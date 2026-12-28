import assert from "node:assert/strict";
import { test } from "node:test";
import { nextAction } from "./next-action.ts";
import type { PastReview, PrState } from "./next-action.ts";

const trusted = ["maintainer"];
const headSha = "a".repeat(40);
const opened: PrState = {
  trigger: { type: "opened" },
  sender: "maintainer",
  author: "maintainer",
  isFork: false,
  isDraft: false,
  isOpen: true,
  headSha,
  reviews: [],
  requests: [],
};
const labelled: PrState = {
  ...opened,
  trigger: { type: "labeled", label: "review", labelledAt: "2026-12-28T10:00:00Z" },
};
const reviewedAt = (finishedAt: string, sha = headSha) => ({ reviews: [{ sha, finishedAt, verdict: "fail" as const }] });
const before = "2026-12-28T09:59:00Z";
const after = "2026-12-28T10:01:00Z";

const triggers: Record<string, PrState> = {
  opened,
  "marked ready": { ...opened, trigger: { type: "ready_for_review" } },
  labelled,
  "dispatched by a rework run": {
    ...opened,
    trigger: { type: "dispatched", task: "review", ref: "refs/heads/main" },
    sender: "github-actions[bot]",
  },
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

// The loop: what follows a verdict, and when a dispatched run is still due.

const older = "b".repeat(40);
const fail = (finishedAt: string, sha = headSha): PastReview => ({ sha, finishedAt, verdict: "fail" });
const pass = (finishedAt: string, sha = headSha): PastReview => ({ sha, finishedAt, verdict: "pass" });
const onMain = "refs/heads/main";
const reviewed: PrState = { ...opened, trigger: { type: "reviewed" } };
const rework: PrState = {
  ...opened,
  trigger: { type: "dispatched", task: "rework", ref: onMain },
  sender: "github-actions[bot]",
};
const dispatchedReview: PrState = { ...rework, trigger: { type: "dispatched", task: "review", ref: onMain } };
const t1 = "2026-12-28T10:01:00Z";
const t2 = "2026-12-28T10:02:00Z";
const t3 = "2026-12-28T10:03:00Z";

for (const [name, state] of Object.entries({ "after a verdict": reviewed, "when rework starts": rework })) {
  const next = (changes: Partial<PrState>) => nextAction({ ...state, ...changes }, trusted).action;

  test(`${name}: the first failed review is reworked`, () => {
    assert.equal(next({ reviews: [fail(t1)] }), "rework");
  });

  test(`${name}: the second failed review, and any after it, goes to the maintainer`, () => {
    assert.equal(next({ reviews: [fail(t1, older), fail(t2)] }), "hand-over");
    assert.equal(next({ reviews: [fail(t1, older), fail(t2, older), fail(t3)] }), "hand-over");
  });

  test(`${name}: the maintainer adding the label restarts the count`, () => {
    const reviews = [fail(t1, older), fail(t1, older), fail(t3)];
    assert.equal(next({ reviews, requests: [{ by: "maintainer", at: t2 }] }), "rework");
  });

  test(`${name}: nobody else can restart the count`, () => {
    const reviews = [fail(t1, older), fail(t3)];
    for (const by of ["stranger", "github-actions[bot]"]) {
      assert.equal(next({ reviews, requests: [{ by, at: t2 }] }), "hand-over", by);
    }
  });

  test(`${name}: a label still waiting for its own review comes before rework`, () => {
    assert.equal(next({ reviews: [fail(t1)], requests: [{ by: "maintainer", at: t2 }] }), "skip");
  });

  test(`${name}: nothing follows a pass, no verdict, or a verdict on an older commit`, () => {
    for (const reviews of [[pass(t1)], [fail(t1, older), pass(t2)], [], [fail(t1, older)]]) {
      assert.equal(next({ reviews }), "skip", JSON.stringify(reviews));
    }
  });

  test(`${name}: a closed PR is left alone`, () => {
    assert.equal(next({ reviews: [fail(t1)], isOpen: false }), "skip");
  });

  test(`${name}: a fork or a stranger's PR is never reworked`, () => {
    assert.equal(next({ reviews: [fail(t1)], isFork: true }), "none");
    assert.equal(next({ reviews: [fail(t1)], author: "stranger" }), "none");
  });
}

test("the factory's own login only starts dispatched runs", () => {
  const sender = "github-actions[bot]";
  assert.equal(nextAction({ ...opened, sender }, trusted).action, "none");
  assert.equal(nextAction({ ...labelled, sender }, trusted).action, "none");
  assert.equal(nextAction({ ...dispatchedReview, author: sender }, trusted).action, "none");
});

test("a run dispatched from anywhere but main does nothing", () => {
  for (const task of ["review", "rework"] as const) {
    for (const ref of ["refs/heads/feat/x", "refs/tags/main", "main"]) {
      const state: PrState = { ...rework, reviews: [fail(t1)], trigger: { type: "dispatched", task, ref } };
      assert.equal(nextAction(state, trusted).action, "none", `${task} ${ref}`);
    }
  }
});

test("a commit a dispatched review has judged is not judged again, so the loop can't feed itself", () => {
  assert.equal(nextAction({ ...dispatchedReview, reviews: [fail(t1, older)] }, trusted).action, "review");
  assert.equal(nextAction({ ...dispatchedReview, reviews: [fail(t1)] }, trusted).action, "skip");
});

test("a dispatched review covers a draft but not a closed PR", () => {
  assert.equal(nextAction({ ...dispatchedReview, isDraft: true }, trusted).action, "review");
  assert.equal(nextAction({ ...dispatchedReview, isOpen: false }, trusted).action, "skip");
});
