import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./temp-dir.ts";

test("a test's temp directory is removed when it ends, and no other", async (t) => {
  const kept = tempDir("factory-test-");
  let removed = "";
  await t.test("a test that uses one", () => {
    removed = tempDir("factory-test-");
    writeFileSync(join(removed, "a.txt"), "x");
  });
  assert.equal(existsSync(removed), false);
  assert.equal(existsSync(kept), true);
});
