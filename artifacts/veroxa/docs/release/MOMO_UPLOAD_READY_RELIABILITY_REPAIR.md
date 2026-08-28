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

## Task 9 locked identity and idempotency-key contract

This section fixes the identity and replay-safety vocabulary required by the
Task 8 boundary. It is a source contract, not a claim that the current runtime
already implements these identifiers or keys.

### Identity authority and scope

Every durable identity is server-issued, opaque, immutable, never recycled, and
scoped to the authorized restaurant tenant. Tenant scope is mandatory in every
lookup, uniqueness constraint, authorization decision, audit join, and
idempotency binding. A filename, email address, client path, browser state,
provider identifier, byte digest, or similarity match is never tenant authority.

The design keeps these logical identities distinct:

- **upload intent** — one deliberate Client request to contribute one original;
- **upload session** — the bounded transfer coordination created for that intent;
- **stored original** — one immutable private Storage object and exact byte
  generation;
- **intake** — the committed recoverable registration that crosses the Task 8
  completion boundary;
- **media asset** — the durable restaurant-owned media lineage associated with
  the intake;
- **rights instruction** — one exact version of provenance, grant, restriction,
  revocation, or other rights state;
- **processing job** — one durable outbox/coordinator request for a specific
  workflow version;
- **stage execution** — one named processing stage at one implementation version
  over one normalized input;
- **derivative** — one exact transform or repair output derived from a named
  parent;
- **content package** — one exact artifact and truth snapshot prepared for
  review; and
- **Ready version** — one validated package version, separate from Team approval
  and every external action.

No identifier may be silently repurposed as another identity. Relationships
between identities are explicit, tenant-scoped, append-auditable, and preserve
the immutable-original lineage. A Client may retain only a safe opaque retry
handle; possession of any identifier or handle is not authorization.

A cryptographic digest of the exact original bytes is evidence and a
duplicate-policy input, not a universal media identity. Identical bytes may be
validly contributed under distinct authorized upload intents, restaurants, or
rights histories. A digest never permits a cross-tenant lookup, association, or
disclosure.

### Idempotency namespaces and bindings

Keys are stable only inside one named operation namespace. Each namespace has
one canonical binding; the same key cannot be reused for a different binding.

- The **upload-intent key** is stable across retry, timeout, refresh, or lost
  acknowledgment for one deliberate Client upload. A new deliberate upload
  receives a new key.
- The **intake-registration key** binds tenant, upload intent, upload session,
  immutable stored-original identity and generation, exact byte digest, and
  registration contract version.
- The **rights-registration key** separately binds tenant, intake, and the exact
  rights-instruction version. Intake retry cannot silently mutate rights.
- The **processing-job key** binds tenant, intake or media asset, and workflow
  graph version.
- The **stage-execution key** binds tenant, media lineage, stage name, stage
  implementation version, and normalized input digest. Any downstream provider
  key is derived from this semantic work identity and remains stable for the
  same authorized attempt.
- The **derivative key** binds tenant, parent artifact identity and digest,
  transform kind, transform version, and normalized parameters.
- The **content-package key** binds tenant, media lineage, exact artifact set,
  exact restaurant-truth snapshot, and package schema version.
- The **Ready-transition key** binds tenant, content package, validation policy
  version, and resulting Ready version.

Random retry tokens, request timestamps, worker attempt numbers, browser
instances, and provider request IDs cannot replace these semantic keys.
Idempotency never grants authority: every execution rechecks current tenant,
membership, rights, RLS, service-role boundary, and applicable action locks.

### Replay, mismatch, and concurrency result

For one namespace, the same key with the same canonical binding converges on the
same durable result and receipt. It must not create another original, intake,
rights record, media lineage, job, provider charge, derivative, content package,
or Ready transition.

The same key with a different tenant, object generation, digest, rights version,
workflow or stage version, normalized input, parameters, truth snapshot, or
package version is an idempotency conflict. The operation fails closed and
becomes a sanitized diagnosable exception; it must not overwrite, relink,
reinterpret, or disclose the earlier result.

Concurrent first use of one key has one winner and one durable outcome. Other
callers reconcile that outcome. A timeout or lost acknowledgment is resolved by
reading the same scoped operation, never by inventing a replacement identity.
Retries preserve the original lineage and recorded rights history.

### Privacy, observability, and retention

Identifiers and idempotency keys contain no restaurant name, user email, object
path, signed URL, token, credential, secret, or media bytes. Client-visible and
ordinary operational evidence uses sanitized opaque correlation identifiers.
Private object binding and sensitive authorization evidence remain restricted to
the least-privileged server-side boundary.

Audit evidence records the namespace, safe correlation identity, canonical
binding version, result identity, attempt disposition, and conflict category
without exposing private payloads. Retention and erasure rules may retire access
or derived data as later policy permits, but an identity is never recycled and
audit lineage must not be reassigned to another tenant or operation.

### Task boundary

Task 9 does not choose upload-session states or expiry semantics (Task 10),
rollout and rollback controls (Task 11), or the complete verification matrix
(Task 12). Tasks 20–33 still define the detailed validation, object-binding,
transaction, receipt, outbox, duplicate-byte, reconciliation, cleanup, recovery,
authorization, and isolation policies before implementation. Later schema and
runtime tasks must materialize this contract without weakening it.

No runtime, database, Storage, Sites, provider, customer-media, or Momo state is
changed by this contract lock.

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
