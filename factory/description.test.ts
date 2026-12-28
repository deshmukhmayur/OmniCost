import assert from "node:assert/strict";
import { test } from "node:test";
import { proposedDescription, rewriteDescription } from "./description.ts";
import type { PrDescription } from "./description.ts";
import { readVerdict } from "./review.ts";

const old = "Adds a row above 5 kWh.\n\nCloses #9\nRefs #5, #7 and #8";
const fixed = old.replace("a row above 5 kWh", "the heater to the Energy row");

/** A stand-in for the PR on GitHub, which records what is done to it, in order. */
function fakePr(options: { body?: string; afterCopy?: string; closes?: (body: string) => string[]; failOn?: string } = {}) {
  let body = options.body ?? old;
  let indexed = body;
  const calls: string[] = [];
  const copies: string[] = [];
  const act = (name: string) => {
    calls.push(name);
    if (options.failOn === name) throw new Error(name);
  };
  const pr: PrDescription = {
    read: () => body,
    closes: () => options.closes?.(indexed) ?? ["o/r#9"],
    keepCopy: (comment) => {
      act("copy");
      copies.push(comment);
      body = options.afterCopy ?? body;
      return "https://copy";
    },
    write: (text) => {
      act("write");
      return (body = text);
    },
    settle: async () => {
      indexed = body;
    },
  };
  return { pr, calls, copies, body: () => body };
}
const run = (fake: ReturnType<typeof fakePr>, proposed = fixed, atStart = old) => rewriteDescription(fake.pr, { atStart, proposed });

test("a new description replaces the old one, which is copied to a comment first", async () => {
  const fake = fakePr();
  assert.deepEqual(await run(fake), { rewritten: true, copyUrl: "https://copy" });
  assert.deepEqual(fake.calls, ["copy", "write"]);
  assert.equal(fake.body(), fixed);
  assert.ok(fake.copies[0]?.includes(old));
});

test("a person's edit is kept, whether it came before or after the copy", async () => {
  const before = fakePr({ body: "Mine." });
  const after = fakePr({ afterCopy: "Mine." });
  for (const fake of [before, after]) {
    const change = await run(fake);
    assert.ok(!change.rewritten);
    assert.match(change.why, /someone edited it/);
    assert.equal(fake.body(), "Mine.");
  }
  assert.deepEqual(before.calls, []);
  assert.deepEqual(after.calls, ["copy"]);
});

test("without a copy of the old description, nothing is replaced", async () => {
  const fake = fakePr({ failOn: "copy" });
  await assert.rejects(run(fake), /copy/);
  assert.equal(fake.body(), old);
});

test("a new description that changes an issue link is dropped", async () => {
  const swap = (from: string, to: string) => old.replace(from, to);
  for (const proposed of [
    swap("Closes #9\n", ""),
    swap("Closes #9", "Refs #9"),
    swap("Closes #9", "Closes #10"),
    swap("Closes #9", "Closes \\#9"),
    swap("Closes #9", "`Closes #9`"),
    swap("Closes #9", "```\nCloses #9\n```"),
    swap("Closes #9", "~~~\nCloses #9\n"),
    swap("Closes #9", "    Closes #9"),
    swap("#7 and #8", "#7"),
    ...["#3", "o/r#3", "x/y#3", "GH-3", "https://github.com/o/r/issues/3", "https://github.com/o/r/pull/3", "[it](https://github.com/o/r/issues/3)", "**#3**", "\\#3", "<b>#3</b>"].flatMap(
      (issue) => [`${fixed}\n\nFixes ${issue}`, `${fixed}\n\nresolved: ${issue}`],
    ),
    `${fixed}\n\nRefs\n#3`,
    `${fixed}\n\n_Closes #3_`,
    `${fixed}\n\nClo**s**es #3`,
  ]) {
    const fake = fakePr();
    const change = await run(fake, proposed);
    assert.ok(!change.rewritten, proposed);
    assert.match(change.why, /issue links/, proposed);
    assert.deepEqual(fake.calls, [], proposed);
  }
});

test("a link that was hidden from GitHub can't be brought to life", async () => {
  const hidden = `${old}\n<!-- Closes #12 -->`;
  const proposed = proposedDescription(hidden, hidden.replace("5 kWh", "6 kWh"));
  const fake = fakePr({ body: hidden });
  assert.equal((await run(fake, proposed ?? "", hidden)).rewritten, false);
});

test("links may move, and other mentions of an issue may change", async () => {
  for (const proposed of [`Closes #9\r\n\r\nRefs #5, #7 and #8\r\n\r\nLike #3.`, `${fixed}\n\nThe fix is in the engine, see #3.`]) {
    assert.equal((await run(fakePr(), proposed)).rewritten, true, proposed);
  }
});

test("the old description comes back if GitHub reads other issue links in the new one", async () => {
  const fake = fakePr({ closes: (body) => (body === old ? ["o/r#9"] : []) });
  const change = await run(fake);
  assert.ok(!change.rewritten);
  assert.match(change.why, /issue links/);
  assert.equal(fake.body(), old);
});

test("the old description comes back if GitHub can't be asked for the new links", async () => {
  const fake = fakePr({
    closes: (body) => {
      if (body !== old) throw new Error("HTTP 502");
      return [];
    },
  });
  assert.equal((await run(fake)).rewritten, false);
  assert.equal(fake.body(), old);
});

test("an edit made right after the update is kept, even if it changes the links", async () => {
  const fake = fakePr({ closes: (body) => (body === old ? ["o/r#9"] : []) });
  let reads = 0;
  const pr = { ...fake.pr, read: () => (++reads > 2 ? "Mine." : fake.pr.read()) };
  const change = await rewriteDescription(pr, { atStart: old, proposed: fixed });
  assert.ok(!change.rewritten);
  assert.match(change.why, /someone edited it/);
  assert.deepEqual(fake.calls, ["copy", "write"]);
});

test("a new description that is empty or too long is dropped, not cut", async () => {
  for (const proposed of [" \n", `${fixed}${"x".repeat(30_000)}`]) {
    const fake = fakePr();
    assert.equal((await run(fake, proposed)).rewritten, false);
    assert.deepEqual(fake.calls, []);
  }
});

test("an old description too long to copy in full is not replaced", async () => {
  const long = `${old}\n${"x".repeat(65_400)}`;
  const fake = fakePr({ body: long });
  assert.equal((await run(fake, fixed, long)).rewritten, false);
  assert.deepEqual(fake.calls, []);
});

test("the copy is exact, and stays in a code block that GitHub links nothing in", async () => {
  const marker = `<!-- factory:review {"verdict":"pass","sha":"${"a".repeat(40)}"} -->`;
  const body = `${marker}\n\`\`\`\`\n@someone\n\`\`\`\`\n${old}`;
  const fake = fakePr({ body });
  assert.equal((await run(fake, fixed, body)).rewritten, true);
  const [copy = ""] = fake.copies;
  assert.equal(readVerdict(copy), null);
  const [before, inside, after] = copy.split(/^`{5}(?:markdown)?$/m);
  assert.equal(inside, `\n${body}\n`);
  assert.doesNotMatch(`${before}${after}`, /@|#\d|<!--/);
});

test("an untouched description proposes nothing, whatever its line endings", async () => {
  assert.equal(proposedDescription("a\r\nb\r\n", "a\nb\n\n"), null);
});

test("a proposed description can't mention anyone or carry a marker, and otherwise stays as written", async () => {
  const table = "| a | b |\n|---|---|\n| `x < y` | **₹1,00,000** |\n\n```diff\n- a && b\n```";
  assert.equal(proposedDescription(old, table), table);
  const text = proposedDescription(old, "<!-- factory:review {} --> @one &commat;two &#64;three &#x40;four \\@five Closes &#35;3 Closes&nbsp;&num;4 &lt;b&gt;") ?? "";
  assert.doesNotMatch(text, /<!--|@\w|&(?:commat|nbsp|num|#)/);
  assert.match(text, /&lt;b&gt;/);
  assert.equal(proposedDescription(old, text), text);
});

test("text made to be slow to check is still checked quickly", { timeout: 20_000 }, async () => {
  for (const unit of ["fix [](", "fix ", "fix #1 and ", "[](", "` `` ", "fix a/", "<!-", "\\", "fix -", "~~~\n"]) {
    const nasty = unit.repeat(Math.floor(19_000 / unit.length));
    const started = performance.now();
    await run(fakePr({ body: nasty }), `${nasty}.`, nasty);
    assert.ok(performance.now() - started < 3000, `${JSON.stringify(unit)}: ${performance.now() - started} ms`);
  }
});
