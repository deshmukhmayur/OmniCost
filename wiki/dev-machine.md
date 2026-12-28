# Dev machine

- 2026-12-28: `docker`, `jq` and `actionlint` were not installed. Factory images could not be run locally. `gh --jq` or Python stood in for `jq`.
- 2026-12-28: `gh issue view <n> --comments` printed only comments when run by an agent. Three sessions hit this. `gh issue view <n> --json title,body,comments` returned the body.

Related: [Spec #5 rollout](spec-5-rollout.md).
