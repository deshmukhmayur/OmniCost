# Spec #5 rollout

Spec: [#5](https://github.com/deshmukhmayur/OmniCost/issues/5), software factory phase 1.

- 2026-12-28: The maintainer stopped an `implement-spec` run that covered the whole spec, saying "I think I need to implement the tickets individually". Since then each ticket has had its own PR into `main`, with no integration branch.
- 2026-12-28: The maintainer asked for T3 Code threads, not only subagents, for tickets where needed.
- 2026-12-28: #7 merged as [PR #14](https://github.com/deshmukhmayur/OmniCost/pull/14) (`46bea5e`).
- 2026-12-28: #8 closed by hand, see [Branch protection](branch-protection.md).
- 2026-12-28: #9 started in the thread "Implement #9: review a PR on the review label", branch `feat/implement-issue-9`. It was asked to save verified Sandcastle and Actions notes in `~/.t3/factory-notes-omnicost/` for #10 and #11.
- 2026-12-28: The issue dependencies gave the remaining order as #9, #10, #11, #12. By the spec, run scripts and prompts are read from `main`, so each ticket can only be fully tried after its PR merges.

Related: [Dev machine](dev-machine.md).
