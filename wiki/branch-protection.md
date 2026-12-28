# Branch protection on main

- 2026-12-28: `gate` became a required status check on `main` of `deshmukhmayur/OmniCost`, accepted only from GitHub Actions (app 15368). Read back the same day, the other settings were unchanged: PR required with no approving review, applies to admins, force pushes and deletion blocked. Source: [#8](https://github.com/deshmukhmayur/OmniCost/issues/8).
- 2026-12-28: `strict` was left `false`, so branches need not be up to date with `main` before merging. #8 did not ask for it. The maintainer asked whether it was needed; the EA recommended leaving it off. Reasons: tickets were merged one at a time, and updating a branch changes its head SHA, which under spec #5 would start another paid review. Worth reopening if several PRs are regularly open at once.
- As of `deshmukhmayur/OmniCost@46bea5e`, CI ran only on `pull_request`, so nothing ran the gate on `main` after a merge.

Related: [Spec #5 rollout](spec-5-rollout.md).
