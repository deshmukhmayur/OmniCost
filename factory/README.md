# The factory

Agents that work on OmniCost's pull requests, run by GitHub Actions through [Sandcastle](https://github.com/mattpocock/sandcastle). None of it is part of the `omnicost` binary or its crate dependencies, and the product's strict-offline rule does not apply here.

## Review

Add the `review` label to a PR. The label disappears when a run takes it, and a comment follows with a pass or fail verdict, findings linked to files and lines, and the commit that was read. Add the label again to repeat it. Nothing is ever pushed, approved or merged.

A run starts only when the PR's branch is in this repository and both its author and the person who added the label are in `trustedLogins`. If nothing happens, look at the **Factory review** runs on the Actions tab.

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
