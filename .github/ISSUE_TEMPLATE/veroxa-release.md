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
4. Pin the first comment's `genesisCommentId` and `genesisEventSha256` in the
   release contract.
5. Advance only:
   `planned -> built -> reviewed -> merged -> database_applied -> site_deployed -> live_verified -> closed`.
6. Use only `WORKING`, `BLOCKED`, `LIVE_VERIFIED`, or `CLOSED`.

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
- `merged`: `merge_commit`
- `database_applied`: `supabase_readback`
- `site_deployed`: `sites_deployment`
- `live_verified`: `live_readback`, `role_lock_verification`
- `closed`: `closeout_summary`
- same-gate `BLOCKED`: `failure_record` plus `blocker.summary` and
  `blocker.nextSafeAction`
- same-gate recovery: `recovery_validation` at `planned`; otherwise
  `candidate_head`, `fix_validation`

## External-action locks

Provider connections and writes, external scheduling, posting, publishing,
messaging, review replies, website writes, and advertising remain locked unless
the owner gives a newer explicit authorization.
