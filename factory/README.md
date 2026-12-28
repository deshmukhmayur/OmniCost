# The factory

Agents that work on OmniCost's pull requests, run by GitHub Actions through [Sandcastle](https://github.com/mattpocock/sandcastle). None of it is part of the `omnicost` binary or its crate dependencies, and the product's strict-offline rule does not apply here.

## Review

Opening a PR that is not a draft, or marking one ready, starts a review. The `review` label asks for one at any time, on drafts too; it disappears when a run takes it. A comment follows with a pass or fail verdict, findings linked to files and lines, the commit that was read and the run that read it. It also names any workflow or factory files the PR changes, for you to read yourself. Nothing is ever pushed, approved or merged.

A run starts only when the PR's branch is in this repository and both its author and the person who triggered it are in `trustedLogins`. Runs on one PR wait for each other. A commit is not reviewed twice:

- without the label, when it already has a verdict;
- with the label, when a review of it finished after the label was added.

A new push does not start a review; add the label. If a run crashes, times out or is cancelled, a note on the PR links to it. If nothing happens at all, look at the **Factory review** runs on the Actions tab.

The **Run the agent** step of a run shows the agent's messages and tool calls as they happen, without tool results.

### Setup, once

```sh
./scripts/setup-factory-review.sh
```

It allows the workflow's trigger in an Actions policy and stores `CLAUDE_CODE_OAUTH_TOKEN`, a token for your Claude subscription that lasts a year. The policy covers `pull_request_target` on `factory-review.yml` only, so another trigger on that workflow has to be added to it.

### Settings

[`settings.ts`](settings.ts) holds the trusted logins, and the agent, model, turn limit and time limit of each task.

## Why a PR can't change its own review

- **Everything the run executes is from `main`.** `pull_request_target` takes the workflow from the default branch, and the job checks out that branch: scripts, prompt, `Dockerfile`, `AGENTS.md`, `intent.md` and glossary. Nothing from the PR is run, built or installed.
- **The PR is data.** Its text, issues, diff and files are written as files for the agent to read, and never put in the prompt.
- **The agent CLI gets no configuration from the PR.** `CLAUDE.md`, `AGENTS.md`, `.claude/`, `.mcp.json`, ignore files and symlinks are left out of the files it sees (`snapshot.ts`), and Claude Code is told to load none of them (`agent.ts`). Changes to them are still in the diff.
- **The agent can only read.** It has no shell, network or write tools, and reads outside its workspace are refused.
- **Credentials are apart.** The GitHub token and the agent's token are never in the same step. The container gets the agent's token only.
- **The log is safe to print.** It is public, and a PR can steer what the agent says. `agent-log.ts` removes the agent's credential and makes sure no line is a [workflow command](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands). Print agent output only through it. An error can quote the PR or the agent too, so every script imports `safe-errors.ts` first.

What is left: text in a PR can still try to talk the agent into a pass, so a pass is advice and the maintainer decides. A PR that changes the factory takes effect once merged, so read those yourself.

## The marker

The first line of each verdict is `<!-- factory:review {"verdict":"fail","sha":"…"} -->`. Anyone can write such a comment, so trust it only when its author is `github-actions[bot]`.

## Working on it

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
node smoke.ts   # the review path against a scripted model API; needs `claude`, not Docker
```

CI runs the first three on every PR. When the factory or toolchain changes, it also builds the image and runs the smoke test in Docker, without secrets.
