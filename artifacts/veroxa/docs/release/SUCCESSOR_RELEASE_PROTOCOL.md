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
3. The controller first creates, reads back, and locks exactly one canonical
   bot-owned successor issue that claims both the initialization key and exact
   predecessor tail. Only after that durable claim exists may it append one
   canonical bot reservation to the closed predecessor. This ordering removes
   any reservation-only reassignment window. Before semantic route validation,
   it relocks only immutable commit-derived predecessor/successor identities;
   a canonical-title or exact-key bot issue with a malformed header blocks a
   duplicate. The static contract checkpoint is a deletion-resistant floor;
   the controller validates and freezes the latest successful exact checkpoint
   extension before every irreversible write, then posts exactly one bot
   genesis and uploads the immutable result.
   A retry reconciles the same issue, reservation, and genesis. An existing
   issue whose reservation is absent or disappeared is a formal blocker; an
   ambiguous issue-create response is relocked but cannot authorize a new
   reservation. The controller never manufactures a replacement. A different PR or head is
   rejected by the issue claim before it can reserve the predecessor.
4. In a new source commit, materialize the receipt in the v2 contract while
   retaining `seed_pending` and a null high-water. The receipt binds the
   original seed candidate/base, immutable genesis-origin run/intent, a
   successful finalizer run with the same canonical request and exact result
   artifact, predecessor tail, and exact reservation comment ID/body digest;
   the materialized contract pins the bot-owned issue and genesis. A failed
   genesis attempt may be finalized by a later successful retry without a
   second genesis. It is not owner-authored mutable ledger state.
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

Every successor append, checkpoint, and merge operation must retain the exact
`seedBaseHead`; a later commit carrying the same predecessor release ID is not
equivalent authority. Merge recovery is admitted only while live `main` equals
the exact integration commit and the rerun still executes workflow code from
the request's exact base; the controller immediately revalidates the
checkpoint, two parents, and tree after its ref compare-and-swap. Before CAS,
the named source and pull-request merge refs remain mandatory. After CAS,
exact live main plus the integration commit's base/candidate parents and tree
remain authority even if GitHub auto-deleted the source branch. It never admits
a merely ancestral integration commit.

Independent GitHub merge automation is outside protocol authority. Live
repository `allow_auto_merge` must be `false`; `main` must have no active
`merge_queue` rule; and the exact PR must have no auto-merge request, queue
enablement, membership, or queue entry. Missing or malformed REST, GraphQL, or
active-rules evidence fails closed during initialization, immediately before
CAS, and for every append transition. Exact relock recovery and durable
recording of an already-applied, identity-proven merge remain available, but
later release progression blocks until the unsafe setting is remediated.

The sole migration exception is the named protocol-v1 controller-install
release (#222 / PR #223): current-main controller repair commits may finish and
close that one bootstrap ledger only when the workflow SHA and checkout both
equal exact live main and the historical merge is proven its ancestor. Its
schema-3 checkpoint admission records that historical-to-descendant binding;
schema v2 and every other release retain strict merge equality.
Protocol-v2 releases never receive that exception.

Every hosted ledger read uses a bounded, duplicate-rejecting two-pass comment
snapshot for both current and predecessor issues. Predecessor CI continuity
enumerates the unfiltered workflow history with the same stable pagination
fence, then classifies terminal/successful attempts locally; advertised counts
above 1,000 must be covered rather than silently capped. A v1 high-water's
single head is legacy-equal; initialized v2 pins workflow and release-candidate
heads separately. The controller repairs
only an unlocked issue whose exact number, URL, pinned author and immutable
body already match the contract, and the workflow runs the same exact relock
recovery on every exit path after intent preparation.

The controller rejects an open predecessor, a non-draft or foreign PR, a head
or base change, a missing/stale/deleted predecessor checkpoint, a competing
predecessor reservation, multiple matching ledger issues, an
unlocked/readback-drifted issue, a symlinked contract, or any attempt to merge
with a null high-water. Marker and mutable-state label text is forbidden in
rendered outcome/acceptance lines.
