import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

test("an uncaught error is printed without workflow commands or credentials, and fails the step", () => {
  const script = `
    import ${JSON.stringify(join(import.meta.dirname, "safe-errors.ts"))};
    await Promise.resolve();
    throw new Error("bad name\\n::error::forged token-1 token-2 token-3");
  `;
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: "token-1", GH_TOKEN: "token-2", APP_TOKEN: "token-3" },
  });
  assert.equal(status, 1);
  assert.match(stdout, /^\[error\] ::error::forged \*\*\* \*\*\* \*\*\*$/m);
  assert.doesNotMatch(stdout + stderr, /^\s*::error::forged|token-\d/m);
});
