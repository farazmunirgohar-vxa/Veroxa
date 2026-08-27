# Momo Upload-to-Ready reliability repair

This successor release repairs the complete Momo media lifecycle from private
original upload through durable intake, browser-independent processing, Veroxa
Ready, and Team review.

## Task 8 locked durable-intake product contract

This section is the source contract for the product boundary only. It defines
what Momo may rely on when Veroxa says an upload is complete. It does not claim
that the current runtime already satisfies the contract.

### Durable completion boundary

Veroxa may acknowledge **Upload Complete** only when both conditions are true:

1. the exact original bytes are durably present in authorized private Storage;
2. one durable, tenant-scoped, recoverable intake record has committed and
   binds that stored original to continued processing.

A Storage response by itself, browser memory, optimistic UI state, a temporary
reservation, an uncommitted request, or downstream processing success is not
upload completion. The acknowledgment boundary is independent of verification,
assessment, enhancement, repair, variant creation, SEO/copy preparation, and
Ready validation.

### Client release after acknowledgment

Once durable intake is acknowledged:

- the upload interaction is finished and must not remain in a saving state;
- Momo may close, refresh, navigate away, or start another upload;
- continued processing is owned by Veroxa and must not depend on that browser
  session remaining open;
- the Client view reports simple post-intake progress and must never make Momo
  repeat a successfully acknowledged upload merely to resume processing.

Downstream failure after acknowledgment is a processing exception. It may
eventually produce **Needs Attention**, but it must not revoke the durable
upload receipt or return the Client to **Saving your upload**.

### Failure and uncertainty semantics

Before the durable completion boundary, Veroxa must not claim success. If
Storage may have succeeded but durable registration is uncertain, Veroxa must
reconcile the same attempt instead of assuming either loss or completion.
Retrying must converge on the same logical intake and must not create duplicate
media records, rights records, processing work, AI charges, derivatives,
content packages, or Ready transitions.

A stored original without a committed intake record is a recoverable internal
exception. Veroxa owns deterministic reconciliation; the restaurant is not the
recovery mechanism.

### Non-negotiable invariants

- The original stays private, immutable, byte-identifiable, and associated only
  with its authorized restaurant and rights history.
- Restaurant, membership, RLS, Storage, and service-role boundaries remain
  fail-closed throughout intake and recovery.
- Connected platforms are not prerequisites for upload, private preparation,
  or Veroxa Ready.
- Ready remains separate from Team approval and from every external action.
- No acknowledgment, retry, recovery, or Ready transition may publish,
  schedule, message, reply, advertise, change a website, or write to a provider.
- Internal state must remain auditable enough to explain whether an attempt is
  uploading, durably accepted, processing, ready, or needs attention without
  exposing private object details to the Client.

### Role contract

Momo supplies authorized media and receives a prompt durable-intake result.
Veroxa owns ordinary processing and recovery after acknowledgment. Team handles
only defined exceptions and reviews an exact Ready package; Team is not required
to keep intake moving and cannot treat Ready as permission to publish.

### Deferred design boundaries

This task intentionally does not select concrete identifiers, idempotency keys,
upload-session states, expiry rules, rollout flags, rollback thresholds, or the
complete verification matrix. Those are locked by Tasks 9–12. Detailed
synchronous validation, object binding, observation, transactions, receipts,
outbox work, duplicate policy, recovery, authorization, and isolation are
defined by Tasks 20–33 before implementation.

Any implementation that weakens or moves this acknowledgment boundary requires
an explicit reviewed contract change; code, UI wording, or a provider response
cannot silently redefine it.

AI prepares. Automation orchestrates. Humans review and approve. Veroxa records
every action.

## Execution control

Work proceeds through the approved strict linear task sequence. A task may start
only after its predecessor has recorded PASS evidence. Release, database,
deployment, and live-state claims remain governed by the canonical release
contract, locked release ledger, exact-head checks, independent review, and
connected production readback.

## Safety locks

No social publishing, scheduling, review reply, provider write, website write,
advertising action, or unrelated external action is authorized. PR #224 remains
an unchanged donor only; no commit from it is accepted wholesale. The historical
stranded upload remains read-only evidence until the explicitly authorized
recovery phase.
