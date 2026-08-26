---
name: Veroxa release
about: Durable gate ledger for one production-bound Veroxa task
title: "[Release Controller] "
labels: []
assignees: []
---

<!-- veroxa-release-controller:v1 -->

# Release

- Release ID: `replace-me`
- Outcome: replace-me
- Status: **WORKING**
- Current gate: **planned**
- Last checkpoint: replace-me
- Blocker: none

## Gate ledger

- [x] planned
- [ ] built
- [ ] reviewed
- [ ] merged
- [ ] database_applied
- [ ] site_deployed
- [ ] live_verified
- [ ] closed

Advance one gate at a time. Every checked gate needs exact evidence below. Use
only `WORKING`, `BLOCKED`, `LIVE_VERIFIED`, or `CLOSED`.

## Acceptance criteria

- [ ] Add measurable outcome criteria before implementation.
- [ ] Preserve role, tenant, evidence, and external-action boundaries.
- [ ] Reconcile GitHub, Supabase, and Sites even when one is unchanged.

## Evidence

- Source baseline:
- Candidate head:
- Pull request:
- Independent exact-head review:
- Hosted workflows:
- Merge commit:
- Supabase migration/readback:
- Sites version/deployment:
- Client/Team/Admin verification:
- Runtime and external-action locks:

## Failure evidence and next safe action

- None.

## External-action locks

Provider connections and writes, external scheduling, posting, publishing,
messaging, review replies, website writes, and advertising remain locked unless
the owner gives a newer explicit authorization.
