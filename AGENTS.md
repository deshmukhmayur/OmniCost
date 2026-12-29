# AGENTS.md

Rust CLI (`omnicost`) that estimates the true cost of creative projects — filament, electricity (MSEDCL slabs), labor, wear-and-tear, GST — for Indian makers and illustrators. v1 scope is 3D printing; the architecture must leave room for art/illustration modules later.

The product brief lives in `intent.md`. Read it before designing anything user-facing (flags, config schema, output format); it is the source of truth for scope and the open questions.

## Constraints that shape code decisions

- **Modular domain split**: core financial metrics (hourly labor, power usage, tax, profit margin) must stay decoupled from domain-specific inputs (printer specs vs. canvas/medium specs). Cost math is shared; the inputs that feed it are pluggable.
- **Zero heavy dependencies**: `clap` for CLI parsing, `serde`/`serde_json` for config. Anything beyond that needs justification.
- **Strict offline**: no network calls, ever. No crates that pull in HTTP clients.
- **Regional defaults**: INR (₹) formatting, GST calculations, and MSEDCL electricity slab tiers must be explicit and user-configurable, never hard-coded assumptions.
- **The factory is separate**: `factory/` holds the agents that review and rework PRs. It is not part of the product, so the dependency and offline rules above don't apply to it, and nothing in the crate may depend on it. See `factory/README.md`.

## Environment notes

- Config lives at `~/.config/omnicost/config.json` (user-editable JSON; validate and fail with a readable message).
- The Rust toolchain may not be installed in a fresh environment. If `cargo` is missing, install via rustup before building or testing; state this rather than silently skipping verification.

## Conventions

- Run `./scripts/gate.sh` before calling work done. CI judges every PR with the same script. If you changed `factory/`, also run its checks, listed in `factory/README.md`.
- INR amounts: format with the ₹ symbol and Indian digit grouping (1,00,000) in user-facing output; store raw values internally.
- New cost components (a material, a slab, a tax rule) are added as data/config, not as new code paths in the cost engine.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues for this repo, via the `gh` CLI. Read an issue's text and comments together with `gh issue view <n> --json number,title,body,labels,comments`. Implementation issues close only when their PR merges into `main` (`Closes #<n>` in the PR body), never by hand. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-label vocabulary: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### Wiki

Dated decisions and findings from past sessions live in `wiki/`, which is gitignored and exists only in the main checkout (the first path in `git worktree list`), not in worktrees or fresh clones. If it is there, read `wiki/index.md` before planning work that spans tickets or changes the repo's setup.
