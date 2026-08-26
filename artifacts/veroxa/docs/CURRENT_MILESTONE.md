# Current Milestone — Reliable Release Completion

The immediate outcome is to make one Veroxa task progress through durable,
evidence-backed gates without repeated refreshes or reconstructed status.

GitHub issue #222 is the sole mutable ledger. Its append-only, hash-chained
transition comments are the only source for current gate, status, candidate,
and blocker state. The repository holds one compact contract and one dated
production snapshot, never a second mutable release-state copy. Historical
release manifests, candidate dispatchers, and duplicated status narratives are
no longer active release gates.

The issue remains locked against public comments. CI commits the validated
ledger tail (event count, final comment ID, and final hash) into the exact-head
attestation, and that tail is rebound immediately before merge.

## Production baseline

The restaurant setup checklist retirement is now reconciled in production:

- GitHub main includes PR #221.
- Supabase is healthy on Pro and the retirement migration is applied.
- The readiness actor guard exists, the retired readiness dimension is absent,
  and no active checklist rows, confirmations, writer, or public access remain.
- Eleven checklist steps and one decision remain privately hash-verifiable.
- Sites v76 is live and responding at `https://veroxasystems.com`.
- Momo's verified owner account remains active with all 18 current restaurant
  facts owner-confirmed.
- Media intake and private preparation do not depend on connected platforms.
- Provider writes, replies, website writes, scheduling, publishing, and other
  external actions remain locked.

## Completion gates

This hardening release is complete only after its unchanged head passes all
four hosted workflows, independent exact-head review, merge, Supabase
unchanged-state readback, an exact Sites checkpoint/deployment, role and lock
verification, and final issue closeout.

Use only `WORKING`, `BLOCKED`, `LIVE_VERIFIED`, or `CLOSED` for status. A failed
gate is evidence and a next action, not a reason to restart the task.
