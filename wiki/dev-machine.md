# Dev machine

- 2026-12-28: `docker`, `jq` and `actionlint` were not installed. ~~Factory images could not be run locally.~~ (Superseded the same day by the Podman entry below.) `gh --jq` or Python stood in for `jq`.
- 2026-12-28: `gh issue view <n> --comments` printed only comments when run by an agent. Three sessions hit this. `gh issue view <n> --json title,body,comments` returned the body.
- 2026-12-28: The maintainer pointed out that Podman was available. Checked: 5.4.2, rootless, arm64, no `docker` alias, and a test container ran. It was used for local testing only; spec #5 kept factory runs on GitHub-hosted runners with Docker. Those are amd64 and rootful, so a local pass does not prove the runner setup.

Related: [Spec #5 rollout](spec-5-rollout.md).
