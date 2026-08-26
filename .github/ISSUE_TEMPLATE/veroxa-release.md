---
name: Veroxa release
about: Durable event ledger for one production-bound Veroxa task
title: "[Release Controller] "
labels: []
assignees: []
---

<!-- veroxa-release-ledger:v1 -->

# Release ledger

- Release ID: `replace-me`
- Outcome: replace-me
- Contract: `artifacts/veroxa/docs/release/CURRENT_RELEASE.json`
- Transition protocol: append-only structured issue comments

This body is immutable release context, not a status page. Derive the current
gate, status, candidate head, and blocker only from the chained transition
comments. Never copy those mutable fields into this body or `CURRENT_STATE`.

## Acceptance criteria

- Add measurable outcome criteria before implementation.
- Preserve role, tenant, evidence, and external-action boundaries.
- Reconcile GitHub, Supabase, and Sites even when one is unchanged.
- Require a fresh exact-head review after every material candidate change.

## Transition protocol

1. Add one comment containing only one `veroxa-release-transition:v1` JSON block.
2. Use contiguous zero-based `sequence` values and the exact previous event's
   canonical `previousEventSha256` (SHA-256 of recursively key-sorted compact
   JSON encoded as UTF-8).
3. Never edit an event comment. Corrections and failures are new events.
4. Pin the first comment's `genesisCommentId` and `genesisEventSha256`, the
   exact issue-body SHA-256, the reviewed immutable `durablePrefixAnchor`, and
   the last accepted `durableCheckpointHighWater` run/check/artifact identity
   and digest in the release contract.
5. Lock the issue before CI. Non-owner marker comments are ignored, never
   interpreted as ledger events.
6. CI proves the contract anchor and latest successful canonical CI checkpoint
   are prefixes of the live chain, then uploads a new gate-bound checkpoint
   only after all tests, exact live head/base reread, a pristine initial
   checkout, unchanged tracked source and index after verification, and strict
   envelope self-validation. Untracked runtime scratch is not reviewed source
   drift. A ready PR must be `reviewed`/`WORKING`. Manual CI
   dispatch is main-only. Re-runs extend successful earlier attempts; a missing
   recorded run/check/artifact fails closed.
7. After the trusted controller reaches `main`, add every event and perform
   every merge through `.github/workflows/release-controller.yml`. Direct
   issue-event writes and merges are prohibited. Each owner-triggered request
   uploads a commit-bound immutable intent before mutation; the pinned
   `github-actions[bot]` event binds that operation and run. The controller
   revalidates exact head/base, issue lock/body, tail, artifact digests,
   integration parents/trees, immutable hosted attestations, and authoritative
   review threads immediately before expected-base ref compare-and-swap. It
   explicitly reruns or dispatches verification because its bot events do not
   recursively trigger workflows, and it reconciles partial success
   idempotently on retry.
8. Advance only:
   `planned -> built -> reviewed -> merged -> database_applied -> site_deployed -> live_verified -> closed`.
   A material defect after review is recorded as `reviewed`/`BLOCKED`, then a
   replacement candidate resets `reviewed -> built` and requires fresh checks
   and review. No `BLOCKED` gate may advance directly: first append another
   same-gate blocker, its exact recovery, or the controlled reviewed-to-built
   reset. A failed closeout is `live_verified`/`BLOCKED`; recovery requires
   fresh live and role/lock readback. `closed` is terminal.
9. Use only `WORKING`, `BLOCKED`, `LIVE_VERIFIED`, or `CLOSED`.

```text
<!-- veroxa-release-transition:v1
{
  "schemaVersion": 1,
  "recordKind": "veroxa_release_transition",
  "releaseId": "replace-me",
  "sequence": 0,
  "from": null,
  "to": "planned",
  "status": "WORKING",
  "candidateHead": null,
  "occurredAt": "replace-with-ISO-8601",
  "previousEventSha256": null,
  "evidence": [
    {
      "kind": "release_contract",
      "url": "https://github.com/owner/repository/pull/replace-me",
      "description": "Immutable release contract candidate.",
      "digest": null
    },
    {
      "kind": "connected_baseline",
      "url": "https://github.com/owner/repository/issues/replace-me",
      "description": "Connected production baseline readback.",
      "digest": null
    }
  ],
  "blocker": null
}
-->
```

## Required evidence by completed gate

- `planned`: `release_contract`, `connected_baseline`
- `built`: `candidate_head`, `build_validation`
- `reviewed`: `independent_review`, `hosted_workflows`
- `merged`: `merge_commit` whose URL is the canonical exact commit URL
- `database_applied`: `supabase_readback`
- `site_deployed`: `sites_deployment`
- `live_verified`: `live_readback`, `role_lock_verification`
- `closed`: `closeout_summary`
- same-gate `BLOCKED`: `failure_record` plus `blocker.summary` and
  `blocker.nextSafeAction`
- `planned` same-gate recovery: `recovery_validation`
- `built` same-gate recovery: `candidate_head`, `fix_validation`
- `reviewed` same-gate recovery: `independent_review`, `hosted_workflows`
- `merged` same-gate recovery: the original canonical `merge_commit`
- `database_applied` same-gate recovery: `supabase_readback`
- `site_deployed` same-gate recovery: `sites_deployment`
- `reviewed -> built` material-fix reset: `candidate_head`,
  `fix_validation`, `review_reset`, and a replacement candidate head
- `live_verified` same-gate recovery: `live_readback`,
  `role_lock_verification`

## External-action locks

Provider connections and writes, external scheduling, posting, publishing,
messaging, review replies, website writes, and advertising remain locked unless
the owner gives a newer explicit authorization.
