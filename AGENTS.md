# Veroxa Operating Contract

This file contains current instructions only; dated narratives and retired guards
remain in history and immutable closeouts but do not override this contract.

## Authority order

Resolve conflicts in this order:

1. the owner's newest explicit instruction;
2. exact connected GitHub, Supabase, and Sites readback;
3. the mutable release-controller GitHub issue;
4. `artifacts/veroxa/docs/release/CURRENT_RELEASE.json`;
5. `artifacts/veroxa/docs/CURRENT_STATE.json` and `CURRENT_MILESTONE.md`;
6. implementation, tests, and dated historical records.

Fail closed when higher-ranked evidence is missing or disagrees with a lower
ranked source. Never convert source intent into a claim about production.

## Release Controller v1

Every task that can reach production uses exactly one mutable GitHub issue as
its release ledger. The repository contract points to that issue and must not
duplicate its changing gate state.

Mutable state exists only as append-only `veroxa-release-transition:v1` issue
comments. Each event is runtime-validated, hash-chained to its predecessor, and
the genesis comment ID/hash plus exact immutable issue-body SHA-256 are pinned
in the repository contract. Never edit an event comment; record a correction,
failure, or recovery as the next event. Keep the ledger issue locked. Ignore
marker text from non-authoritative authors; it is not release state and must not
be able to deny CI.

The ordered gates are:

`planned -> built -> reviewed -> merged -> database_applied -> site_deployed -> live_verified -> closed`

Only these user-facing statuses are allowed:

- `WORKING`: useful work can continue without user input.
- `BLOCKED`: a named external dependency, missing authority, or unresolved
  defect prevents the next gate.
- `LIVE_VERIFIED`: production evidence matches the accepted outcome.
- `CLOSED`: the ledger contains the final evidence and no gate remains.

Rules:

- Advance one gate at a time and attach the gate-specific evidence in the new
  structured event.
- Do not skip the database or Sites gates when no runtime source changed;
  record an exact unchanged-state readback instead.
- A failed attempt stays in the issue as evidence. Record the precise failing
  gate, rollback state, and next safe action instead of reconstructing it later.
- One task has one release issue, one source branch, one pull request, and one
  current blocker. Do not create competing status packets.
- A material defect after review records a same-gate blocker, then resets
  `reviewed -> built` with a replacement candidate. It must pass fresh hosted
  checks and fresh exact-head review. A closeout failure is recorded at
  `live_verified`, recovered only with new live/role/lock readback. `closed` is
  terminal; later work starts a new release.
- A `BLOCKED` gate is sticky. It can only receive another same-gate blocker,
  its schema-defined same-gate recovery, or the controlled
  `reviewed/BLOCKED -> built/WORKING` replacement reset; it cannot advance.
- CI must prove the contract prefix, static checkpoint floor, and latest
  successful canonical CI checkpoint are prefixes of the final live chain. The
  `durableCheckpointHighWater` pins the accepted floor before replacement; deletion of its run,
  check, or artifact is a blocker, never permission to fall back. Re-runs must
  extend the latest successful earlier attempt. CI uploads a new immutable
  checkpoint only after all tests, a final live/base reread, a pristine initial
  checkout, unchanged tracked source and index after verification, and strict
  envelope self-validation. Untracked runtime scratch is not reviewed source
  drift. Ready PRs require exact
  `reviewed/WORKING`; manual CI dispatch is main-only.
- Once `.github/workflows/release-controller.yml` exists on `main`, every
  authoritative ledger append and every merge must use that owner-triggered,
  main-sourced, globally serialized controller. Direct issue-event writes and
  direct UI/API merges are prohibited. The controller runs only committed
  bundles and commit-pinned actions. Before any mutation it uploads an
  immutable operation-intent artifact; its ledger event is authored by the
  pinned `github-actions[bot]` ID and binds the exact controller run and
  operation digest. Owner comments remain a one-release bootstrap exception
  only through `merged`; all later events require that bot provenance.
- A controller request is either owner `workflow_dispatch` or an exact owner `veroxa-controller-request:v1`
  comment envelope on the dynamically resolved predecessor/candidate ledger; committed code rejects every other sender, issue, or envelope.
- Immediately before merge, the controller independently verifies the PR head,
  expected live base, locked/open issue and immutable body, ledger tail,
  unexpired artifact digests, immutable hosted attestations, integration
  parents/trees, and authoritative review threads. It then advances `main` to
  the reviewed two-parent integration commit with an expected-base Git ref
  compare-and-swap. A rerun must reconcile a posted comment, completed ref
  update, merge event, or terminal issue close idempotently; it must never
  duplicate or skip the durable ledger event. Retries may relock only an exact number/URL/author/body-bound ledger; merge retries use exact-base workflow code and immediately reread the post-CAS integration, parents, tree, and checkpoint.
- Independent GitHub merge automation stays disabled (`allow_auto_merge=false`, no `main` `merge_queue`, PR auto/queue state, or malformed REST/GraphQL/rules proof); initialization, pre-CAS merge, and appends fail closed while exact relock and post-CAS reconciliation remain operable.
- The controller-install release is trust-on-first-use; no later release may use its bootstrap exception.
- Never store credentials, bypass tokens, customer media, or private payloads in the ledger.
The active v2 ledger is `https://github.com/farazmunirgohar-vxa/Veroxa/issues/229`; all release routing reads `CURRENT_RELEASE.json`, never a literal issue number.

## Successor release initialization

The controller-install predecessor (#222) is terminal, locked, and reserved by the active successor. The successor ledger (#229) is controller-authored and at `built/WORKING`; its source contract carries a materialized protocol-v2 `initialized` receipt with a non-null split-head checkpoint high-water. Read the ledger for the exact current sequence and candidate, and use the required same-gate blocker/recovery path for every replacement head.

After `closed`, one same-repository draft PR carries a protocol-v2
`seed_pending` contract with zero placeholders and null high-water; it cannot
append, verify, deploy, or merge. Dispatch main-sourced `initialize_release`
with exact draft PR head/base and terminal predecessor tail. The controller validates both plus the predecessor's pinned checkpoint floor and frozen latest exact extension, reserves the
exact predecessor tail only after creating/readback-locking the canonical bot claim, blocks malformed bot claims and ambiguous create/reservation promotion, revalidates around every mutation, and posts/readbacks one bot genesis,
then emits a receipt that separately pins the immutable genesis-origin intent and a successful same-request finalizer with its exact result artifact. An existing claim whose predecessor reservation is absent or disappeared is a blocker, never a repairable vacancy. Every later successor operation remains bound to the exact seed base; post-CAS recovery uses exact live-main integration parents/tree even after source-branch deletion. The only ancestry exception is the named v1 controller-install release (#222/PR #223), with a typed schema-3 checkpoint binding from historical merge to proven exact live-main descendant; it cannot apply to v2 successors. A different PR/head against that predecessor is rejected. A source commit may then materialize that
receipt while retaining `seed_pending`; only its exact `planned -> built`
controller event may run, which obtains the first CI checkpoint. Materialize
that checkpoint and clear the seed in a later source commit; any replacement
head follows the normal blocker/recovery path. Only a v2 seed may have null
high-water; merge rejects it, and successors never regain owner bootstrap.
Hosted current/predecessor comments and unfiltered predecessor CI history use bounded, duplicate-rejecting two-pass snapshots with run status classified locally, avoiding GitHub's filtered 1,000-result cap.

## Reconcile before changing

At the start of a release or resumed session:

1. read the active release contract and linked GitHub issue;
2. read canonical GitHub `main` and the candidate pull-request head;
3. read the production Supabase project, applied migration ledger, relevant
   Edge versions, role/tenant evidence, and runtime locks;
4. read the current Sites project/version and custom-domain status;
5. update only the release issue when mutable gate state changed.

Do not ask for a refresh merely to recover context that these sources can
provide.

## Build and verification

- Use `artifacts/veroxa-sites` as the canonical Sites application source.
- Use `supabase/migrations` as the canonical database migration source; the
  matching Sites migration is a generated byte-for-byte deployment mirror.
- Prefer narrow, forward-only changes. Do not rewrite already-applied
  migrations or bundle unrelated cleanup with a product repair.
- Active checks must assert behavior, authority, migration parity, and safety
  invariants. Do not bind current CI to historical commit hashes, candidate
  path lists, or dated prose markers.
- Generate hashes and exact-commit attestations during verification. Do not
  maintain large hand-edited fingerprint manifests.
- Use ephemeral, deterministic synthetic tenants for destructive or mutation
  tests. Never use Momo's production owner or customer data as a test fixture.
- Required hosted checks remain `CI`, `Sites Verify`, `Supabase Verify`, and
  `Veroxa Verify` on the unchanged candidate head.

## Review and merge

GitHub Copilot review quota is exhausted until the owner explicitly says it is
restored. Do not request Copilot review or buy paid overage.

For the active route, Codex owns implementation, objective verification, and
release execution. A separately spawned independent review agent that did not
implement or deploy the candidate owns the exact-head code review. It must
report findings by severity and explicitly state whether any critical, high,
or actionable issue remains. A material fix requires a new review of the new
stable head.

Merge only through the trusted release-controller workflow, when all four
hosted workflows pass, the exact reviewed head/base are unchanged and
mergeable, the successful reviewed checkpoint equals the live ledger tail, no
authoritative actionable thread remains, every hosted run has an immutable
candidate/base/integration attestation, and no known actionable defect remains.
Merge and production deployment are separate gates.

## Deployment order

For an authorized release:

1. merge the exact reviewed tree;
2. apply any forward Supabase migration and read it back;
3. deploy changed Edge functions and verify exact active source/version;
4. checkpoint the Sites lifecycle checkout and wait for a terminal deployment;
5. directly read the exact deployment status and custom domain;
6. verify relevant Client, Team, and Admin behavior plus all external locks;
7. mark `LIVE_VERIFIED`, then close the release ledger.

Sites source edits must be made through the Sites lifecycle checkout under
`/workspace/sites`. A no-op or unchanged platform still needs readback evidence
in the release issue.

## Identity and authority

- `faraz.munir.gohar@icloud.com` is the verified real-owner Client account for
  Momo's House San Antonio. This supersedes every older development-proxy
  classification for that exact active identity and membership only.
- A real-owner Client can confirm its complete restaurant truth and submit
  authorized current-offering media.
- Team cannot confirm or alter owner truth. Team first decides an exact package
  only after Veroxa marks it Ready.
- Admin capabilities remain backend-only unless a newer owner instruction
  explicitly authorizes an Admin UI.
- Future owner assignment remains Team-only and requires exact, recent,
  structured evidence. Never infer authority from an email address alone.

Client, Team, and Admin tests must use distinct accounts and prove both allowed
and denied paths. Tenant, RLS, Storage, audit, byte-lineage, and exact-package
boundaries remain mandatory.

## Product and external-action locks

The retired restaurant setup checklist must remain absent from Client and Team
UI, active APIs, writers, confirmations, and readiness. Its private hashed
history may remain for audit. The active restaurant path is complete owner
truth, then connected-platform status. Platform connection is a publishing
requirement only; it must not gate media upload or private Veroxa preparation.

The following remain locked unless the owner gives a newer, explicit
authorization: provider/account connections, external scheduling, posting,
publishing, messaging, review replies, website writes, advertising, and every
other external write. Internal approval is not permission to publish.

## Connected production identifiers

- GitHub: `farazmunirgohar-vxa/Veroxa`
- Supabase: `mwqkhsvdezeykdpqhqec` (Pro)
- Sites: `appgprj_6a53d07c7c28819182801cf35dfd30de`
- Live domain: `https://veroxasystems.com`

These identifiers locate evidence; they do not by themselves authorize a mutation.
