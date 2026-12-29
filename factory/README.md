# The factory

Agents that work on OmniCost's pull requests, run by GitHub Actions through [Sandcastle](https://github.com/mattpocock/sandcastle). None of it is part of the `omnicost` binary or its crate dependencies, and the product's strict-offline rule does not apply here.

## Review

Opening a PR that is not a draft, or marking one ready, starts a review. The `review` label asks for one at any time, on drafts too; it disappears when a run takes it. A comment follows with a pass or fail verdict, findings linked to files and lines, the commit that was read and the run that read it. It also names any files the PR changes that run the factory or shape how it judges code, for you to read yourself: `.github/`, `factory/`, `AGENTS.md`, `CLAUDE.md`, `intent.md`, `GLOSSARY.md` and `scripts/gate.sh`. A review never pushes, and nothing in the factory approves or merges.

The verdict also shows among the PR's checks, as the status `factory/verdict` on the commit that was read: green for a pass, red for a fail, with a link to the run. The `review-pr` job beside it only says whether the review ran, so it is green after a fail too. A newer commit has no status until it is reviewed itself, and a run that ends without a verdict sets none. The status is advice like the comment, so don't make it a required check. If it can't be set, the run's log has a warning and everything else goes on; the comment is the record.

A run starts only when the PR's branch is in this repository and its author is in `trustedLogins`, and it was triggered by someone on that list or dispatched by another factory run. Runs on one PR wait for each other. A commit is not reviewed twice:

- without the label, when it already has a verdict;
- with the label, when a review of it finished after the label was added.

A new push does not start a review; add the label. If a run crashes, times out or is cancelled, a note on the PR links to it. If nothing happens at all, look at the **Factory review** runs on the Actions tab.

The **Run the agent** step of a run shows the agent's messages and tool calls as they happen, without tool results.

## Rework

A failed review starts a rework run. An agent edits the PR's files to fix the findings, the gate runs on the result, and only a commit that passes is pushed. CI runs on it, and the rework run asks for another review. A comment says what was done.

If the fix makes a statement in the PR's description wrong, the agent may correct it, because the next review judges the PR by its description. The change is made after the push and before that review. The comment then says that the factory rewrote the description, and links to a comment that keeps the old text. The old description stays, and the comment says why, when:

- someone edited it while rework ran;
- the new text changes an issue link (`Closes`, `Refs` and the like), or GitHub does not confirm that they are the same;
- the new text is empty or too long, or the old text is too long to keep in a comment.

The agent can't change the title; it says so in its account if that is now wrong.

The second failed review since you last added `review` adds `ready-for-human` and stops. Adding the label starts the count again. Rework also stops, pushes nothing and adds `ready-for-human` when:

- the gate still fails after the last try;
- the agent changed none of the PR's files, or changed one of the files listed above, an agent's configuration or an ignore file;
- the GitHub App is not set up.

If you push while it works, it stops and leaves your branch alone. The factory never removes `ready-for-human`.

To start a run by hand, use **Run workflow** on `main` in the Actions tab. It follows the same rules, so it does nothing unless the latest commit has a failed review that is still due for rework.

## Setup, once

```sh
./scripts/setup-factory-review.sh   # reviews
./scripts/setup-factory-rework.sh   # rework, after reviews work
```

The first allows the review workflow's triggers in an Actions policy and stores `CLAUDE_CODE_OAUTH_TOKEN`, a token for your Claude subscription that lasts a year. It has Claude accept the token first, with one short prompt, and stores nothing if Claude refuses it. If that can't be checked, it says why and asks. The second makes sure that policy lists `workflow_dispatch`, which is how rework asks for a review, then walks you through creating the GitHub App rework pushes with. It stores `FACTORY_APP_CLIENT_ID` (a repository variable) and `FACTORY_APP_PRIVATE_KEY`.

Both secrets go into the GitHub Actions environment `factory`, which accepts runs on `main` only and has no reviewers. Each script creates it if needed, and corrects its rules if they differ. Only the review and rework jobs name it. `pull_request_target` runs [count as runs on `main`](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments#deployment-branches-and-tags), so PRs still start reviews.

To turn rework off, delete the App's key. The next failed review then adds `ready-for-human` instead of starting an agent. While a repository secret of the same name exists, GitHub falls back to it, so delete that as well.

```sh
gh secret delete FACTORY_APP_PRIVATE_KEY --env factory
```

### Moving from repository secrets

For a setup made before the environment existed. The factory keeps working throughout: a secret the environment lacks still comes from the repository.

1. Run both setup scripts, from the branch that adds the environment and before merging it. They ask for a new Claude token and a new App key, because GitHub never shows a stored secret again. Keep the App and its old key.
2. Merge.
3. Let a PR fail a review, and wait until rework has pushed a commit.
4. Run `./scripts/delete-old-factory-secrets.sh`. It checks that both secrets are in the environment and that a review and a rework have worked since, and only then offers to delete the repository ones. The secrets stay readable from every branch until this is done.
5. Delete the App's old key, which the script reminds you of.

If you merge first, the next factory run makes GitHub create the environment without any rule. Nothing is exposed, because it is empty, and the setup scripts add the rule before they store anything.

The policy covers `factory-review.yml` only: a new trigger there has to be added to it. `factory-rework.yml` needs no policy, because GitHub blocks only `pull_request_target` by default.

## Settings

[`settings.ts`](settings.ts) holds the trusted logins, the agent, model, turn limit and time limit of each task, and how often rework may try to pass the gate.

## Why a PR can't take over a run

- **Everything a run executes is from `main`.** `pull_request_target` takes the workflow from the default branch, and every job checks out `main`: scripts, prompts, `Dockerfile`, `AGENTS.md`, `intent.md` and glossary. A run dispatched from another branch is refused. The one place the PR's code runs is the gate's container.
- **The PR is data.** Its text, issues, diff and files are written as files for the agent to read, and never put in the prompt.
- **The agent CLI gets no configuration from the PR.** `CLAUDE.md`, `AGENTS.md`, `.claude/`, `.mcp.json`, ignore files and symlinks are left out of the files it sees (`snapshot.ts`), and Claude Code is told to load none of them (`agent.ts`). Changes to them are still in the diff.
- **The agent has no shell or network tools.** The review agent can only read. The rework agent can also edit, but only under `pr/` and in a copy of the PR's description. Reads outside the workspace are refused.
- **Credentials are apart.** The agent's token, the GitHub token, the App's key and the App's token are each in a step of their own. The agent's container gets the agent's token only. Of all the factory's jobs only `review-pr` may write commit statuses (`statuses: write`), with the GitHub token, which the agent's step never gets.
- **The gate's container holds nothing** (`gate.ts`). It gets no environment and no credential, and works on a copy of read-only files. All that comes back is its output and whether it passed. It runs `main`'s `scripts/gate.sh`, so the PR can't loosen it.
- **The commit comes from the agent's edits** (`rework.ts`), never from files the gate could write to. It is built from git objects, so the PR's attributes, filters, symlinks and hooks have no say, and it is exactly the tree the gate judged.
- **Protected files are checked on the final diff**, by `main`'s code, before the gate and the push.
- **A new description is checked by `main`'s code** (`rework.ts`, `description.ts`) before it is posted: it can't mention people, carry an HTML comment or a verdict marker, contain the agent's credential, or change an issue link. GitHub's own list of linked issues is compared again ten seconds afterwards, because it lags behind an edit, and the old text put back if it differs. The agent still rewrites something its own work is judged against. The linked issues stay out of its reach, so on a PR without one, read the new text with more care.
- **The push can't overwrite anything** (`push.ts`). It is never forced, and fails if the branch is not exactly where rework started, even if it was wound back or deleted. The App's token lasts for that job, covers this repository only and can't change workflows.
- **The log is safe to print.** It is public, and a PR can steer what the agent says. `agent-log.ts` removes the agent's credential and makes sure no line is a [workflow command](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands). Print agent output only through it. An error can quote the PR or the agent too, so every script imports `safe-errors.ts` first.

- **The secrets are for runs on `main` only.** They are in an environment that refuses a job on any other branch, so a workflow pushed to a branch can't read them.

What is left: write access still means full trust. A workflow pushed to a branch can act as `github-actions[bot]`, and so post a false verdict, and anyone with write access can set `factory/verdict` on any commit by hand, so a green one proves nothing by itself. `main` needs no approving review, so whoever can merge can change what runs there. Text in a PR can still try to talk an agent into a pass or a bad edit, so a pass is advice, rework is a commit like any other, a rewritten description is the agent's word, and the maintainer decides. The PR's code can also fake a passing gate in rework's container; CI then judges the commit again. A PR that changes the factory takes effect once merged, so read those yourself.

## The marker

The first line of each verdict is `<!-- factory:review {"verdict":"fail","sha":"…"} -->`. Anyone can write such a comment, so trust it only when its author is `github-actions[bot]`. The loop cap counts only these markers, so a run that crashed or was skipped neither uses up a try nor starts another run.

## Working on it

In `factory/`:

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
node smoke.ts   # the review path against a scripted model API; needs `claude`, not a container
```

With the agent image, the smoke test also runs rework and the gate. Build the image from the repository root:

```sh
podman build -t omnicost-factory -f factory/Dockerfile --build-arg AGENT_UID="$(id -u)" --build-arg AGENT_GID="$(id -g)" .
FACTORY_IMAGE=omnicost-factory FACTORY_ENGINE=podman node factory/smoke.ts
```

Always use that name, and keep the image for the next ticket: a first build can take 6 minutes or more, and a later one reuses its layers. With Docker, build with `docker` and leave out `FACTORY_ENGINE`.

Lint the workflows with [actionlint](https://github.com/rhysd/actionlint/releases/tag/v1.7.12) 1.7.12, the version CI uses. Run it from the repository root, or it reports errors that `.github/actionlint.yaml` ignores:

```sh
actionlint
```

A smoke run that fails keeps its temp directory and prints where it is. Delete it when you are done.

CI runs the type check, the tests and the lint on every PR. When the factory, toolchain or gate changes, it also builds the image and runs the smoke test in Docker, without secrets.
