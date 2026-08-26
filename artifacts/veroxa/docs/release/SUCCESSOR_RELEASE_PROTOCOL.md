# Successor Release Initialization (protocol v2)

Use this procedure only after the contract named in
`CURRENT_RELEASE.json` has a validated terminal `closed` ledger. In the current
v1 migration, issue #222 is `site_deployed/BLOCKED` at sequence 28: first use
the controller for same-gate recovery, then `live_verified`, then `closed`.
Initialization never bypasses that repair or terminal readback.

1. Create one same-repository draft PR whose candidate contract is a v2
   `seed_pending` contract. It must use issue number and genesis placeholders
   of zero, all-zero digest placeholders, and a null durable high-water.
2. Read the closed predecessor tail and invoke `Release Controller` from
   `main` with an `initialize_release` request. Use owner `workflow_dispatch`
   or one exact owner comment envelope on the dynamically resolved predecessor
   ledger. Bind the exact draft PR number/head/base and predecessor tail; no
   controller code may use a literal issue number.
3. The controller creates or reads back exactly one locked bot-owned issue,
   posts exactly one bot genesis event, and uploads the immutable operation
   result containing the initialization receipt. A retry with the same request
   reconciles the same issue and genesis rather than creating another.
4. In a new source commit, materialize the receipt in the v2 contract while
   retaining `seed_pending` and a null high-water. The receipt binds the
   original seed candidate/base, controller run, and predecessor tail; the
   materialized contract pins the bot-owned issue and genesis. It is not
   owner-authored mutable ledger state.
5. Dispatch one main-sourced `append_event` for that new exact head. While the
   receipt remains `seed_pending`, the controller admits only
   `planned -> built / WORKING`; it reruns the candidate checks and mints the
   first durable CI checkpoint. No review, deploy, or merge transition is
   admitted in this state.
6. Materialize the accepted checkpoint and change the receipt state to
   `initialized` in a later source commit. Because that is a replacement
   candidate head, first record a same-gate `built/BLOCKED` event that retains
   the prior accepted candidate, then record `built/WORKING` recovery against
   the new exact head. Normal controller append and merge requests are
   admitted only after the v2 contract has a non-null high-water.

The controller rejects an open predecessor, a non-draft or foreign PR, a head
or base change, multiple matching ledger issues, an unlocked/readback-drifted
issue, or any attempt to merge with a null high-water.
