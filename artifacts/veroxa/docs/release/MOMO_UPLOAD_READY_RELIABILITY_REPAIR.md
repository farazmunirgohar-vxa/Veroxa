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
  exact restaurant-truth snapshot, exact current rights-instruction identity and
  version, and package schema version.
- The **Ready-transition key** binds tenant, content package, exact current
  rights-instruction identity and version, validation policy version, and
  resulting Ready version.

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

### Rights-version invalidation and stale-decision exclusion

Every package and Ready receipt records the exact rights-instruction identity
and version that authorized its artifacts. The authoritative current rights
version is re-read before package commit, Ready validation, every Team decision,
and every later use. A stale, revoked, restricted, superseded, missing, or
conflicting rights version fails closed.

If rights change after a package or Ready version exists, one append-only,
tenant-scoped invalidation event supersedes the affected package and Ready
receipt. It records server time, prior and new rights versions, sanitized reason
code, affected lineage, and recovery owner. The invalidated version immediately
becomes non-actionable and cannot be approved, rejected as if current, exported,
or used by downstream work. Processing and Ready writes for the affected
lineage halt until a new authorized package is built and validated.

Team approve or reject is an atomic compare-and-set over the current rights,
restaurant-truth, artifact-set, package, and Ready versions. A concurrent rights
change wins by making the stale decision fail closed. A later grant never
reactivates an old package or Ready receipt; it requires a new version with new
evidence. Invalidation preserves the private original, immutable history, and
sanitized audit lineage and never grants deletion, provider, publishing,
scheduling, or other external-action authority.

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

## Task 10 locked upload-session state and expiry contract

This section fixes the server-authoritative upload-session lifecycle that
surrounds the Task 8 completion boundary and uses the Task 9 identities. It is a
source contract, not a claim that the current runtime already implements these
states or deadlines.

### Canonical internal states

Every session has exactly one current state plus an append-auditable transition
history. State belongs to one tenant, upload intent, and immutable session
identity; browser memory, UI text, a signed URL, or a provider response cannot
change it.

- **reserved** — the server issued a bounded tenant-scoped transfer reservation,
  but has not observed an active transfer or stored original.
- **transferring** — server-confirmed transfer activity exists, but exact private
  Storage completion has not been established.
- **stored_pending_intake** — the exact immutable original is durably observed,
  but the recoverable intake transaction has not committed.
- **reconciling** — Storage, transfer, or registration outcome is uncertain, or a
  server recovery owner is proving the same session's durable outcome.
- **accepted** — the exact original and committed recoverable intake record meet
  the Task 8 boundary. This is the only session state that authorizes **Upload
  Complete**.
- **expired_empty** — the transfer window ended and an authoritative, race-safe
  read proved that no stored original and no valid active transfer claim exist.
- **cancelled_empty** — an authorized pre-storage cancellation proved that no
  stored original exists.
- **needs_attention** — bounded ordinary reconciliation cannot safely determine
  or complete the outcome. This is a durable exception, not upload completion
  and not permission to discard bytes.

A generic `failed` state is forbidden because it loses whether bytes may exist,
whether intake committed, and who owns recovery. Public status wording is a
later Client contract; these internal names must not expose private object
details.

### Allowed transition semantics

The healthy path is:

`reserved -> transferring -> stored_pending_intake -> accepted`

The server may skip `transferring` when authoritative Storage observation first
sees the complete object, and may move any unresolved pre-acceptance state to
`reconciling`. Reconciliation returns only to an evidence-supported state:
`stored_pending_intake`, `accepted`, `expired_empty`, or
`needs_attention`.

`reserved` or `transferring` may become `expired_empty` or
`cancelled_empty` only after the race-safe absence proof defined below.
`stored_pending_intake` and `reconciling` cannot become an empty terminal
state merely because time passed, a browser disappeared, or a capability
expired. Once bytes may exist, Veroxa owns reconciliation.

`accepted` is terminal for the upload session: it never expires, rolls back,
or returns to a saving state. Retry returns the same durable receipt and
downstream processing continues under its own durable identities.
`needs_attention` may move only through an explicitly claimed recovery back to
`reconciling`; recovery preserves the same upload intent, object binding,
rights history, and audit lineage.

Every transition is an atomic compare-and-set over the expected prior state and
records server time, actor class, reason code, safe correlation identity, and
contract version. Stale, backward, cross-tenant, or conflicting transitions fail
closed. Concurrent transition attempts have one winner and all other callers
re-read that result.

### Server-authoritative clocks

A session is issued with immutable, server-stamped UTC timestamps and the policy
version that produced them:

- `created_at`;
- `transfer_expires_at`, the absolute last instant at which new transfer work
  may be admitted;
- optional `transfer_inactivity_expires_at`, advanced only by authoritative
  server-observed transfer progress and never beyond the absolute deadline; and
- `client_retry_handle_expires_at`, a separate limit on Client recovery-handle
  use that cannot stop server-owned reconciliation.

All comparisons use server time with `now >= expires_at` meaning expired.
Client clocks, browser heartbeats, page visibility, local retry counters, signed
URL timestamps, and provider-local status are not authoritative. A signed URL
or upload capability may expire earlier for security, but its lifetime neither
proves session expiry nor changes durable state.

Policy may issue a replacement capability for the same still-valid session
after current authorization and binding checks. It cannot silently extend the
absolute transfer deadline or create a second upload intent. Any approved
policy-version change applies prospectively and is auditable; existing deadlines
do not drift because configuration changed.

### Race-safe expiry decision

Expiry is an evidence-producing transition, never a clock-only cleanup. At or
after the applicable deadline, one server owner atomically claims evaluation
and re-reads:

1. the tenant-scoped session and expected state;
2. any unexpired server-confirmed transfer claim;
3. authoritative private Storage evidence for the bound object generation; and
4. any committed intake receipt for the same idempotency binding.

The result is deterministic:

- a matching intake receipt yields `accepted`;
- a matching stored original without intake yields
  `stored_pending_intake` and server-owned reconciliation;
- an uncertain or changing observation yields `reconciling`;
- a valid active transfer claim defers expiry until the claim settles or its
  bounded lease ends; and
- only proven absence of intake, stored original, and valid active transfer
  yields `expired_empty`.

Expiry evaluation is idempotent and safe under concurrent upload completion,
registration, retry, and cleanup. It never overwrites an accepted receipt,
deletes or replaces a possible original, changes tenant association, or treats
silence as absence.

### Retry, cancellation, and cleanup boundary

Retry within a live session uses the same Task 9 upload-intent and session
bindings. A lost acknowledgment, refresh, navigation, or browser close never
creates a replacement session automatically. Reusing a key after
`expired_empty` or `cancelled_empty` returns that same terminal receipt; a new
deliberate upload requires a new upload-intent key.

Cancellation is only an empty-session outcome. If bytes exist or may exist,
cancellation becomes reconciliation and later retention, rights, or deletion
policy decides their authorized disposition. Session expiry by itself never
deletes Storage, rights evidence, intake, media lineage, audit history, or
downstream work.

Numeric time budgets, capability refresh limits, cleanup batching, and
stored-without-registration recovery mechanics are refined by Tasks 20–33,
including Task 31 and Task 32. Schema, RPC, worker, and Client wording
implementation remains in later tasks. Task 11 owns rollout and rollback
controls, and Task 12 owns the complete verification matrix.

### Conservative retention, discard, and deletion disposition

Until a separately reviewed retention and deletion policy is implemented and
its exact later authority is present, automatic or operator-triggered byte
deletion is disabled. Cancelled, revoked, discarded, duplicate, uncertain, and
unregistered data is placed in private tenant-scoped quarantine; access and
downstream use are disabled, but the immutable original, receipts, rights
history, and sanitized audit lineage are preserved. Session expiry, browser
loss, duplicate classification, rights revocation, Team rejection, rollback,
cost pressure, or elapsed time alone never authorizes deletion.

Any later disposition instruction must be server-issued, versioned,
tenant-scoped, idempotent, and bind the exact original generation, derived
lineage, current rights and retention policy, disposition reason, legal and
operational hold result, authorizing actor or controller receipt, and server UTC
eligibility time. The original and every derivative are classified separately.
A hold, uncertainty, stale version, mismatched generation, missing authority, or
cross-tenant reference blocks disposition.

Authorized deletion uses a two-phase durable state:
`quarantined -> disposition_pending -> disposed`. Before each byte mutation it
rechecks the exact generation and holds; afterward it verifies Storage absence,
invalidates capabilities and caches, writes a non-reusable tombstone, and
retains sanitized immutable evidence without private paths or media bytes.
Crash, retry, duplicate worker, Storage/database disagreement, and reconciler
overlap converge on the same outcome. Partial or ambiguous deletion becomes
Needs Attention and cannot be reported as disposed. A new upload never reuses
the deleted identity or inherits its rights.

No runtime, database, Storage, Sites, provider, customer-media, or Momo state is
changed by this contract lock.

## Task 11 locked rollout flags and rollback contract

This section fixes how the Task 8–10 design may be introduced, halted, and
recovered. It is a source contract only: it does not enable a flag, change
runtime configuration, deploy code, migrate data, admit customer uploads, or
claim that any rollout stage is active.

### Fail-closed control plane

Every rollout control is server-owned, versioned, auditable, and defaults to
disabled when missing, malformed, stale, unreachable, or inconsistent. Client
storage, query parameters, browser code, tenant-supplied metadata, build-time
defaults, provider responses, and UI state cannot enable a capability.

The control plane evaluates all applicable scopes before each consequential
write: global emergency stop, environment, release candidate, tenant cohort,
tenant, workflow version, and capability. The most restrictive result wins.
No flag grants tenant membership, rights, RLS, service-role, release,
deployment, Ready, Team-decision, or external-action authority.

The logical controls are distinct:

- **new-intake admission** — permits creation of a new v2 upload intent and
  session only for an explicitly eligible cohort;
- **durable-intake commit** — permits the Task 8 acceptance transaction only
  after exact Storage, identity, rights, and authorization evidence passes;
- **intake reconciliation** — permits bounded recovery of already admitted
  sessions, including stored-without-intake cases;
- **processing wake** — permits accepted intake to enqueue or wake the durable
  Upload-to-Ready graph, but never by itself permits disclosure to, submission
  to, or spend with an external inference provider;
- **provider execution** — separately permits one named inference stage to send
  an allowed data class to one approved provider under an exact current
  authority and cost receipt;
- **Ready write** — permits one validated content package to enter Veroxa Ready;
- **Client and Team projection** — permits the corresponding read model to be
  shown after its source records and authorization rules are proven.

A capability may enable only when all of its declared dependencies are enabled
and healthy. Admission cannot imply commit; commit cannot imply processing;
processing cannot imply Ready; Ready cannot imply Team approval or any external
action. Publishing, scheduling, messaging, review replies, website writes,
advertising, and provider-account writes are outside this flag family and
remain independently disabled.

### Provider-execution authority and ambiguous submissions

A processing wake authorizes internal orchestration only. External inference is
disabled unless the provider-execution capability and an unexpired,
least-privileged authority receipt both pass. The receipt binds tenant, media
lineage, stage and implementation version, provider and model class, purpose,
allowed input and output data classes, semantic stage key, monetary ceiling and
currency, credential scope, release and rollout-policy versions, issuer,
issued-at and expiry times, and the applicable privacy, rights, and
external-action locks. Missing, stale, mismatched, broader, or unreadable
evidence disables execution.

Each provider attempt has one durable state machine:
`reserved -> submitted -> acknowledged -> succeeded | failed`, with
`submitted -> ambiguous -> acknowledged | needs_attention`. A durable
pre-submission receipt is committed before any request; acknowledgment, redacted
provider receipt, charge disposition, and output digest are recorded afterward.
The same semantic stage key is used as the provider idempotency key where the
provider supports it.

An ambiguous idempotent request is reconciled by status read or safe replay of
the same provider key. An ambiguous non-idempotent request is never
automatically resubmitted: it is polled or reconciled within the bounded policy,
then routed to owned Needs Attention if uniqueness cannot be proven. Timeout,
worker crash, retry, lease loss, or operator action cannot invent a new semantic
key or exceed one chargeable execution for one binding. Provider inference
authority never authorizes provider-account changes, public writes, publishing,
scheduling, messaging, or disclosure outside the receipt.

Every admitted session records the exact release, workflow graph, policy, and
rollout-control versions used at admission. Cohort assignment is deterministic
and sticky for that upload intent. A refresh, retry, worker attempt, or flag
change cannot silently move in-flight work to another cohort or reinterpret its
stored evidence. A compatible forward recovery may change execution version
only through an auditable migration rule that preserves the same identities,
rights, original, receipts, and idempotency bindings.

### Ordered rollout stages

Rollout proceeds only forward through these evidence gates; no stage is inferred
from code presence or a green build:

0. **Dormant** — all v2 write controls are disabled. Read-only comparison and
   deterministic fixture evaluation may run without changing canonical state.
1. **Isolated synthetic** — exact-version synthetic tenants exercise intake,
   reconciliation, processing, Ready validation, negative authorization, and
   rollback in disposable non-customer scope.
2. **Production-parity synthetic** — the exact reviewed release, migrations,
   configuration shape, worker topology, and observability are exercised with
   synthetic data while every external-action lock remains closed.
3. **Restricted pilot admission** — only a separately authorized exact tenant
   cohort may create new sessions. This stage is unavailable before the
   governed merge and deployment gates, the complete Task 12 matrix, exact-head
   independent review, production isolation readback, and any later
   task-specific production receipt. The tracker alone cannot authorize it.
4. **Measured expansion** — additional cohorts may be admitted only after the
   prior cohort's complete observation window is evaluated against the same
   versioned promotion policy and no stop condition is active.

Each stage has an immutable promotion record binding the release and deployment,
flag-policy version, exact cohort, observation interval, evidence set, approver
or controller authority, and rollback owner. Promotion fails closed when
evidence is missing, expired, sampled from a different version, aggregated
across tenants in a way that hides failures, or unable to prove external-action
locks. Stage skips, percentage drift, and ad hoc tenant inclusion are forbidden.

Concrete cohort sizes, observation durations, latency and error budgets, and
backlog limits are versioned acceptance inputs owned by Task 12 and the later
performance and production gates. Until those values are reviewed and bound,
they are unset and promotion is prohibited; an operator cannot substitute an
informal threshold.

### Automatic halt and rollback triggers

The system immediately selects the safest applicable response when any of these
conditions is observed:

- **emergency disable all v2 writes** for cross-tenant access, authorization or
  rights bypass, private-original disclosure or mutation, credential exposure,
  an external-action lock breach, or inability to determine whether one
  occurred;
- **disable new admission and Ready writes, preserve reconciliation** for
  receipt divergence, duplicate canonical records, conflicting object
  generations, lost lineage, duplicate provider spend, non-idempotent stage
  output, an incorrect Ready transition, or evidence that retry changed the
  logical upload;
- **pause promotion and expansion** when the versioned Task 12 error, latency,
  retry, reconciliation-age, Needs Attention, backlog, or cost budget is
  exceeded;
- **fail closed or freeze the affected capability** when required telemetry,
  audit events, configuration readback, release identity, worker lease
  evidence, Storage observation, or tenant-scoped health is absent, stale,
  malformed, or internally inconsistent.

Security, privacy, authorization, rights, integrity, external-action, and
observability triggers have zero tolerance and do not wait for a sample
threshold. Performance triggers use the exact versioned budget and window; a
healthy aggregate cannot mask one tenant's safety or integrity failure. Manual
pause may be more restrictive than automation, but no manual action may suppress
a trigger, forge health, broaden a cohort, or bypass a failed gate.

A halt decision records sanitized reason code, affected control and scope,
observed release and configuration versions, server time, safe correlation
identity, evidence reference, and recovery owner. Public evidence never includes
private object paths, customer media, account data, raw logs, signed URLs,
tokens, or credentials.

### Deterministic rollback behavior

Rollback is a controlled mode, not deletion and not a backward schema migration.
The order is:

1. atomically disable new-intake admission for the affected scope and verify
   readback;
2. disable the smallest unsafe downstream write capability, including Ready
   writes when correctness is uncertain;
3. keep safe read-only status and bounded reconciliation available for already
   admitted sessions when doing so cannot worsen the incident;
4. classify every in-flight session using its pinned rollout version and the
   Task 10 evidence rules; and
5. route uncertainty to reconciling or needs_attention with an explicit owner.

Rollback never marks an uncertain upload empty, revokes an accepted receipt,
deletes or overwrites a possible original, recycles an identity, changes tenant
association or rights, fabricates completion, repeats paid work, or performs an
external action. If reconciliation itself may be unsafe, it is also disabled
and the affected work is durably quarantined without exposing private details.

Database and Storage changes are forward-only. If a deployed schema or runtime
defect requires repair, the response is a compatible forward fix or a
controller-governed application rollback that retains all durable evidence; it
is never destructive migration reversal. Old code may resume only when it is
proven compatible with the current schema, receipts, policy versions, and
in-flight records.

Rollback is verified only when the authoritative control plane reads disabled
for new affected work, no post-halt admissions or prohibited writes occurred,
all in-flight sessions are accounted for, originals and receipts remain
intact, tenant and rights boundaries pass, duplicate side effects and charges
are absent or quarantined, and every external-action lock remains closed.
Restoration requires root-cause evidence, a reviewed fix, fresh exact-head
checks, the complete relevant Task 12 matrix, a new authorized release record,
and a new staged promotion. A prior healthy flag state is never restored merely
because time passed.

### Task and authority boundary

Task 12 owns the complete positive, negative, concurrency, failure, recovery,
rollback, and observability verification matrix plus the concrete promotion
budgets. Later schema, API, worker, UI, security, review, merge, deployment, and
production tasks implement and prove this contract.

No Task 11 text authorizes a production flag mutation. Production enablement or
rollback execution requires the independently applicable release-controller,
deployment, and exact-target operator authority at the later named gate.
No real Momo upload, historical-upload recovery, Supabase or Storage mutation,
Sites change, provider action, deployment, merge, publishing, or scheduling is
performed by this contract lock.

## Task 12 locked complete verification matrix

This section defines the minimum evidence needed to prove the Task 8–11
contracts and the later Upload-to-Ready implementation. It is a verification
contract, not evidence that implementation or production already passes. A row
is mandatory whenever its scoped surface exists; unavailable, skipped, muted,
flaky, quarantined, expected-failure, or manually forced results are not PASS.

### Evidence identity and result rules

Every result binds the repository, exact candidate commit and tree, base commit,
release-ledger tail, schema and migration head, deployed runtime versions,
workflow graph and policy versions, rollout-control version, fixture-set
digest, test command or workflow identity, attempt, server time, and artifact
digest. Browser and production evidence also binds environment, authenticated
role class, tenant fixture, viewport where relevant, and the exact deployment.

PASS requires the asserted state and every prohibited side effect to be checked.
A timeout, missing assertion, ambiguous outcome, stale deployment, unmatched
fixture, unavailable telemetry, or changed candidate is BLOCKED or FAIL, never
inferred success. Functional or safety failures require root cause and a fresh
run on a repaired exact head. Infrastructure retries may be retained as
evidence, but their successful rerun cannot erase the failed attempt.

Tests use deterministic synthetic tenants, identities, objects, media, rights,
and provider doubles until a later task holds separate production authority.
No historical or fresh Momo media, private customer identifiers, object paths,
signed URLs, credentials, raw logs, or payload bytes enter ordinary test
artifacts. Destructive cases use disposable isolated fixtures. Every suite
confirms that external publishing, scheduling, messaging, review replies,
website writes, advertising, and unrelated provider writes remain zero.

### Required matrix

| Area | Positive proof | Negative, race, and recovery proof | Required evidence layer |
| --- | --- | --- | --- |
| Contract and schema | Task 8–11 vocabulary, state enums, identifiers, keys, flag dependencies, receipts, audit fields, and version fields match one generated contract. | Unknown state, missing version, nullable authority field, malformed key, backward transition, or flag dependency drift is rejected. Migration mirrors are byte-identical and applied in order. | Static contract test, generated-schema test, migration lint and parity, database integration. |
| Tenant, membership, and rights | Authorized Client and service paths operate only on their tenant and exact current rights version; package, Ready, and Team decisions bind that version. | Cross-tenant IDs, guessed opaque IDs, stale or revoked membership, stale rights, role confusion, object-path substitution, and direct table or Storage access fail closed without existence disclosure. Rights change before, during, or after Ready atomically invalidates stale packages and Team decisions without reviving them on a later grant. | Unit authorization, database RLS, Storage policy, RPC integration, rights-race transaction tests, authenticated Client and Team tests. |
| Upload identity and idempotency | One deliberate upload creates one intent, session, original, intake, rights record, processing job, lineage, package, and Ready transition with stable receipts. | Concurrent first use, replay, timeout, refresh, lost acknowledgment, reordered delivery, and same-key mismatch converge or conflict exactly as Task 9 requires; duplicate records, work, artifacts, charges, and Ready transitions remain zero. | Property and concurrency tests, transaction integration, durable receipt and audit readback. |
| Session lifecycle | Healthy reserved to transferring to stored_pending_intake to accepted flow produces Upload Complete only at accepted. | Every forbidden transition, stale compare-and-set, expired capability, cancellation race, browser disappearance, clock skew, and accepted-session expiry attempt fails or reconciles without returning to saving. | State-machine model test, server-clock integration, concurrent transition stress. |
| Storage and registration boundary | Exact private immutable bytes and matching generation are observed before atomic recoverable intake commits. | Storage success before registration, registration retry after lost response, object absent, wrong generation, wrong digest, partial transfer, overwrite attempt, observation uncertainty, and transaction rollback never fabricate completion or discard possible bytes. | Storage emulator or isolated project integration, transaction fault injection, immutable-object readback. |
| Expiry and stored-byte recovery | Proven empty sessions become expired_empty or cancelled_empty; stored bytes reconcile to stored_pending_intake or accepted. | Completion at the expiry boundary, active-claim expiry, changing Storage observation, duplicate reconcilers, worker crash, and cleanup overlap have one safe winner. Silence never proves absence and cleanup never deletes uncertain data. | Deterministic clock, race injection, lease/restart test, storage and receipt reconciliation. |
| Durable processing graph | Accepted intake wakes the exact graph and each stage records durable claim, input, output, attempt, and terminal result independent of the browser. | Worker crash before and after side effect, lease expiry, duplicate wake, out-of-order event, stale stage version, retry exhaustion, dead letter, and coordinator restart converge without lost or repeated semantic work. | Queue/outbox integration, restart and fault-injection suite, event-ledger assertions. |
| Provider spend and side effects | Authorized inference work requires the distinct provider-execution capability plus an exact current authority and budget receipt; it uses the semantic stage key and records durable pre-submission, acknowledgment, result, and redacted charge evidence. | Missing, expired, mismatched, or overbroad authority; retry; timeout; duplicate worker; provider ambiguity; budget exhaustion; disabled calls; or changed inputs never disclose data, multiply chargeable work, or reuse a result across tenants. Ambiguous non-idempotent work is never automatically resubmitted and reaches owned Needs Attention when uniqueness cannot be proven. | Provider double plus bounded authorized sandbox test, authority-receipt and data-class tests, ambiguity/restart fault injection, idempotency ledger and cost-accounting assertions. |
| Decode and media security | Allowed files are byte-sniffed, size-bounded, safely decoded, normalized, and retain the private immutable original. | Extension or MIME spoofing, truncated bytes, polyglot content, decompression bomb, hostile metadata, malformed dimensions, unsupported codec, parser timeout, and resource exhaustion fail safely without code execution, public exposure, or tenant leakage. | Corpus unit tests, sandbox integration, memory and timeout limits, security scanner. |
| Verification and assessment | Valid media receives deterministic technical verification, quality evidence, private assessment, and an auditable uncertainty outcome. | Missing evidence, low confidence, provider disagreement, unsafe content, or unavailable model abstains or routes to Needs Attention; it never invents restaurant truth or silently passes. | Golden corpus, metamorphic tests, model/provider contract tests, private evidence readback. |
| Enhancement and repair | Safe enhancement preserves content identity, creates deterministic versioned derivatives, and records exact changes. | Over-edit, unsupported repair, unsafe crop, quality regression, hallucinated content, changed digest, or failed comparison retains the original and rejects or escalates the derivative. | Golden-image metrics, visual regression with reviewed tolerance, artifact identity and lineage tests. |
| Destination variants and SEO/copy | Required variants, alt text, captions, tags, hashtags, filenames, and SEO fields bind the exact artifact set and restaurant-truth snapshot. | Missing destination, stale truth, forbidden claim, duplicated copy, invalid dimensions, package mutation, or connected-platform absence blocks the affected package but never upload or private preparation. | Schema and content-policy tests, deterministic snapshots, package-hash integration. |
| Ready proof | Ready is written once only when every required stage and artifact in one exact package passes the policy version and exact current rights version. | Missing, stale, conflicting, revoked, unverified, or cross-version evidence; retry; concurrent validator; rights change before or after Ready; stale Team decision; or post-validation mutation prevents or append-invalidates Ready. Ready never implies Team approval or external action. | Ready validator unit and transaction tests, rights-revocation and Team-decision race integration, immutable package and invalidation receipts. |
| Retention, quarantine, and disposition | Cancelled, revoked, discarded, duplicate, uncertain, or unregistered data enters private tenant-scoped quarantine with use disabled and originals, receipts, rights history, and sanitized audit lineage preserved. | Expiry, browser loss, Team rejection, revocation, rollback, stale policy, missing authority, hold, wrong generation, cross-tenant reference, duplicate deleter, crash, and Storage/database disagreement cannot delete or falsely report disposition. Until the separately reviewed policy and authority exist, every byte-deletion attempt fails closed. | Retention-policy unit tests, Storage and database integration, capability/cache invalidation, two-phase disposition and reconciliation fault injection, privacy scan. |
| Client experience | Client shows Uploading until transfer, Upload Complete promptly at accepted, then simple Checking, Preparing, Veroxa Ready, or Needs Attention; it supports another upload and survives refresh, navigation, suspension, and browser close. | No private/internal terminology, object detail, foreign asset, Team control, false success, stuck busy state, or connected-platform prerequisite appears. Lost network and stale subscription recover by authoritative read. | Authenticated browser E2E, refresh/offline tests, mobile and desktop accessibility. |
| Team experience | Team sees exception-first diagnostics, correct tenant, original and edited outputs, changes and SEO work, exact Ready package, and typed approve or reject controls. | Team cannot confirm restaurant truth, alter original or lineage, approve a stale package, omit a rejection reason, cross tenant, or turn approval into publication. | Authenticated Team browser E2E, role and stale-state tests, accessibility and responsive checks. |
| Connected-platform independence | Upload, intake, processing, package creation, and Ready pass with no publishing accounts connected. | Missing, expired, or misconfigured publishing connections cannot block pre-Ready work and cannot trigger connection, token, provider, or public writes. | Integration and browser tests with all external connectors absent and write counters at zero. |
| Rollout and rollback | Each Task 11 stage reads the exact flag policy, cohort, dependencies, evidence, and promotion record; most-restrictive scope wins. | Missing or stale config, scope conflict, unauthorized tenant, stage skip, metric breach, telemetry loss, kill switch, and rollback during every lifecycle state halt exactly the intended writes while preserving safe recovery. | Flag evaluator property tests, configuration readback, staged synthetic canary, rollback and in-flight accounting suite. |
| Observability, privacy, and audit | Safe correlation traces one logical upload across receipts, stages, retries, rollout decisions, Team decision, and Ready proof with server timestamps and recovery owner. | Logs, metrics, traces, errors, tracker evidence, and artifacts contain no media bytes, private object paths, signed URLs, tokens, credentials, emails, or raw provider payloads; missing or contradictory telemetry blocks promotion. | Structured-event schema tests, secret and privacy scans, trace completeness and retention checks. |
| Performance and bounded work | Healthy intake acknowledgment, processing, queue depth, leases, retries, scans, and per-upload cost remain within the budgets below under expected and burst load. | Slow Storage, slow database, queue burst, stuck worker, provider latency, retry storm, oversized asset, and recovery backlog shed or defer work safely without false acknowledgment, duplicate spend, starvation, or unbounded scan. | Deterministic load and soak tests, query plans, worker metrics, cost and resource assertions. |
| Release and production parity | Required CI, Sites Verify, Supabase Verify, and Veroxa Verify pass on one unchanged head; independent review, governed merge, migrations, deployment, canary, role readback, and locks bind that same lineage. | Branch drift, stale review, missing artifact, changed base, migration drift, wrong deployment, partial rollout, unresolved finding, or failed live readback blocks advancement and invokes Task 11 controls. | Immutable hosted attestations, release ledger, deployment receipts, production read-only and authorized synthetic canary evidence. |

### Deterministic fixture and fault set

The minimum fixture set contains:

- two synthetic tenants with Client and Team roles plus unauthorized, revoked,
  expired, and service-role actors;
- valid small and large images across every supported codec and orientation;
- exact duplicate bytes, visually similar but different bytes, same filename with
  different bytes, and different filename with same bytes;
- truncated, empty, oversized, malformed, spoofed, polyglot, metadata-hostile,
  unsupported, decompression-risk, and decode-timeout inputs;
- current, stale, revoked, absent, and conflicting rights and restaurant-truth
  versions, including revocation before, during, and after Ready and a concurrent
  Team decision;
- absent, expired, mismatched, and least-privileged provider authority receipts;
  provider doubles with idempotent and non-idempotent ambiguous submission,
  delayed acknowledgment, duplicate charge, and bounded status-reconciliation
  behavior;
- quarantined original and derivative lineages with holds, stale disposition
  policy, wrong generation, duplicate deletion, partial Storage/database
  outcomes, cache and capability invalidation, and deletion disabled;
- every Task 10 session state and every allowed and forbidden transition;
- crash points before and after Storage observation, intake commit, outbox write,
  provider submission and acknowledgment, artifact write, package commit, and
  Ready transition;
- zero, one, and many concurrent callers, workers, reconcilers, subscriptions,
  and rollout evaluators; and
- external connectors absent, invalid, and read-only, with all write sinks
  replaced by counters that must remain zero.

Seed, fake clock, fault schedule, expected identities, and expected audit events
are versioned and reproducible. Mutation, property, fuzz, and fault-injection
runs publish the seed and minimal sanitized counterexample. A random run without
a replayable seed cannot close a gate.

### Initial quantitative budgets

These are conservative promotion gates for the first eligible release. They are
measured per tenant and in aggregate; the stricter result governs.

- From authoritative Storage-complete observation to durable accepted receipt:
  p95 no more than 3 seconds, p99 no more than 10 seconds, and no healthy
  attempt above 15 seconds.
- Receipt divergence, duplicate originals, duplicate intake or rights records,
  duplicate semantic provider work or charges, duplicate packages, incorrect
  Ready transitions, cross-tenant access, original mutation or disclosure, and
  prohibited external writes: exactly zero.
- Valid synthetic attempts that end in an unexplained or ownerless state:
  exactly zero. Every injected unrecoverable case reaches a named
  needs_attention record with one recovery owner.
- Reconciliation claim acquisition: p95 no more than 30 seconds after the
  configured wake; an eligible stored-without-intake synthetic case reaches a
  definitive state within 5 minutes; no recovery item remains unobserved beyond
  two scan intervals.
- For a healthy supported asset with available authorized dependencies,
  accepted-to-Ready is p95 no more than 20 minutes and p99 no more than
  45 minutes. Provider time outside Veroxa control is reported separately and
  cannot hide internal queue or retry delay.
- A worker or reconciler may hold a bounded lease for at most 2 minutes and must
  renew only with authoritative progress. Retry policy permits at most 5
  attempts per stage with exponential backoff, jitter, and a 30-minute total
  ordinary-recovery horizon before durable Needs Attention.
- Recovery and periodic scans process bounded pages of at most 100 records and
  prove stable memory and query cost during a 4x expected burst. The initial
  hard ceilings are 2 concurrent processing stages and 2 reconciliation claims
  per tenant, 8 of each across the release, plus 1 provider execution per tenant
  and 4 provider executions across the release. Missing or higher configuration
  fails closed; later increases require reviewed versioned budgets.
- Eligible healthy processing work is claimed at p95 within 30 seconds and p99
  within 2 minutes; no oldest eligible item may exceed 5 minutes. Per-tenant
  queue depth may not exceed 2 times its active concurrency ceiling and release
  queue depth may not exceed 4 times its active ceiling. Exceeding either depth
  or age disables new admission and pauses promotion while safe recovery
  continues.
- Provider cost per semantic stage is at most one chargeable execution for the
  same binding and must stay within the separately approved per-stage monetary
  ceiling. If that ceiling is absent, provider execution is disabled.
- Rollout configuration and authority readback must be no older than 5 minutes;
  the newest health, queue, retry, cost, and lock telemetry must be no older than
  2 minutes, with no observation gap above 2 minutes. Durable audit-event
  ingestion must complete within 60 seconds. A stale or missing sample freezes
  the affected capability and cannot be excluded from a promotion window.
- Among eligible healthy, non-fault-injected attempts, unexplained terminal
  processing failure and unexpected Needs Attention are exactly zero. The
  retrying-attempt rate must be at most 5 percent per stage and end-to-end over
  each promotion window; two attempts with the same unexplained failure reason
  in any rolling hour pause admission and promotion even when the percentage
  remains below 5 percent. Expected fault-injection outcomes are reported in a
  separate denominator and must reach their exact recovery or Needs Attention
  result; they cannot dilute or improve the healthy rate.

For every rate, the evidence records the named metric, exact numerator,
denominator, exclusions, tenant and aggregate scope, server-time window, minimum
sample, and release, workflow, policy, configuration, and deployment versions.
The denominator contains every eligible attempt in the window; missing or
ambiguous attempts count as failures. Safety, rights, privacy, integrity,
authority, duplicate-spend, and external-action rates permit no exclusions and
remain exactly zero.

Any later budget change is a reviewed versioned contract change, never an
operator override. Security, privacy, authority, rights, data integrity, and
external-action invariants have zero tolerance regardless of performance.

### Promotion sample and observation gates

- **Isolated synthetic:** every matrix row passes; at least 100 deterministic
  lifecycle cases include all fixture and crash classes, plus a 1-hour 4x burst
  soak with zero invariant breach.
- **Production-parity synthetic:** at least 25 complete supported assets pass on
  the exact deployed versions over at least 24 hours; every fault class that is
  safe for that environment is exercised, all budgets pass, and all external
  write counters remain zero.
- **Restricted pilot:** a separately authorized exact tenant cohort begins with
  one concurrent upload and one-at-a-time admission. Each of the first five
  authorized uploads must be observed through its terminal pre-Team state, with
  a minimum 24-hour observation after the fifth before any expansion. A safety
  or integrity failure immediately rolls back; a performance budget breach
  pauses promotion.
- **Measured expansion:** a cohort may at most double after 7 consecutive days
  and at least 20 eligible uploads on the unchanged release and policy, only
  when every budget and matrix obligation remains green. No automatic
  percentage or tenant expansion exists.

If authorized pilot volume does not reach a sample minimum, the system stays at
that stage; low volume is not failure and not permission to infer safety.
Production-parity synthetic evidence cannot authorize a real tenant, and the
tracker cannot supply production authority.

### Gate ownership and task boundary

Tasks 13 and 14 obtain independent design and security review of Tasks 8–12 and
resolve findings. Tasks 15–111 implement and repeatedly execute the applicable
matrix rows. Tasks 112–140 retain their separate merge, deployment, production,
recovery, browser, rollback, cleanup, and closeout authorities and evidence.

### Task 14 finding-resolution map

- **F13-H01** is resolved by exact rights-version bindings, append-only
  invalidation, stale Ready and Team-decision exclusion, and mandatory rights
  race tests.
- **F13-H02** is resolved by the distinct provider-execution capability, exact
  least-privileged authority and budget receipt, durable ambiguity state
  machine, and the prohibition on automatic replay of ambiguous
  non-idempotent work.
- **F13-H03** is resolved by private quarantine and deletion-disabled defaults,
  exact later disposition authority, two-phase idempotent disposition,
  generation and hold checks, tombstones, capability/cache invalidation, and
  Storage/database crash-race tests.
- **F13-M01** is resolved by numeric control and telemetry freshness, queue age
  and depth, concurrency, retry, failure, Needs Attention, sample, window, and
  denominator rules. Unset or stale values remain fail-closed.

These corrections are source design only. They do not claim implementation,
review, rollout, deployment, production, provider, deletion, or Momo readiness.
Any material correction to this exact contract requires fresh independent
exact-head review before Task 14 can pass.

A later task may strengthen this matrix or add implementation-specific rows but
cannot delete, skip, mute, weaken, aggregate away, or relabel a required
negative assertion. No production claim is valid until the exact applicable
rows pass at their required evidence layer.

Task 12 performs no generic code review, production test, rollout promotion,
flag mutation, database or Storage write, Sites change, provider call, customer
media access, Momo mutation, merge, deployment, publication, or scheduling.

AI prepares. Automation orchestrates. Humans review and approve. Veroxa records
every action.

## Task 20 locked minimal synchronous validation contract

This section fixes the smallest server-owned validation path that may cross the
Task 8 durable completion boundary. It is a source design contract, not a claim
that the current route, schema, policies, or Client already implement it.

### Outcome and acknowledgment rule

The synchronous intake request has one job: convert an already transferred
private original into one durable, recoverable, tenant-scoped accepted intake,
or return a truthful non-accepted state for the same attempt.

**Upload Complete** is authorized only when the server returns the exact durable
receipt for a session whose canonical Task 10 state is `accepted`. HTTP success,
a Storage upload response, object metadata, browser state, a reservation, a
queued request, or a downstream result cannot substitute for that receipt.

The request must not keep the restaurant browser open for verification,
assessment, processing, or Ready work. Once the accepted receipt exists,
everything after intake is independent of that request and browser.

### Ordered synchronous validation

The route performs only the following bounded work, in this order:

1. **Parse and authenticate.** Reject an unknown contract version, malformed
   identifier or idempotency binding, missing authenticated actor, anonymous
   actor, unsupported role, or oversized request before any tenant or Storage
   lookup.
2. **Authorize without disclosure.** Lock the exact tenant-scoped upload intent
   and session, recheck current active Client membership and actor binding, and
   compare the canonical Task 9 request hash. A foreign, guessed, stale,
   cancelled, expired-empty, mismatched, or unauthorized attempt fails without
   revealing whether another tenant's session or object exists.
3. **Resolve exact replay.** If the same authorized binding is already
   `accepted`, return the same immutable receipt and identities. A replay never
   creates or rewrites media, rights, instructions, processing work, audit
   roots, artifacts, charges, or Ready state. A same-key content mismatch is a
   conflict and cannot be repaired by choosing either request.
4. **Observe the completed original.** For a live non-accepted session, obtain
   one authoritative private Storage-complete observation for the reserved
   object. Client claims, filenames, signed-transfer responses, cached metadata,
   browser progress, list eventual consistency, and silence are not evidence of
   completion. Task 21 fixes the immutable object binding and Task 22 fixes the
   observation algorithm; this task does not weaken or preempt either.
5. **Commit durable intake.** If authorization, request binding, and Storage
   observation agree, execute the one atomic registration transaction defined
   by Tasks 23–28. The transaction either commits the accepted session,
   immutable original lineage, rights, restaurant association instruction,
   ingestion receipt, processing outbox work, and audit correlation together,
   or commits none of them.
6. **Return the committed result.** Read back the exact accepted receipt from
   the authoritative database transaction and return only opaque Client-safe
   identities, public status, server time, and the status-read handle. Private
   object paths, signed URLs, raw metadata, account data, internal evidence,
   service credentials, and media bytes are never returned or logged.

Authorization is checked before any existence-sensitive lookup and again inside
the security-definer transaction. RLS, table privileges, Storage policies, and
function grants remain independent layers; possession of an opaque identifier
or authenticated role alone is never authorization.

### Minimal declared-envelope checks

Before Storage observation, the synchronous path may validate only cheap,
deterministic admission facts already bound to the session:

- contract and policy version;
- tenant, actor, upload-intent, session, and idempotency identities;
- active server-time session eligibility;
- the canonical request hash and exact replay/mismatch result;
- the declared image MIME envelope and the 1-byte through 20-MiB service
  ceiling;
- the server-issued private upload namespace and immutable-object intent; and
- the exact owner-rights attestation envelope required for durable
  registration.

These checks are admission and binding checks, not media truth. Declared MIME,
extension, filename, dimensions, browser-reported size, menu context, or
restaurant context cannot prove the bytes' format, safety, quality, content,
dish identity, current offering, or readiness.

Tasks 21–26 define the exact object, Storage, transaction, rights, association,
and receipt fields. Task 33 defines the final authorization and isolation
matrix. Until those contracts pass, an implementation cannot infer omitted
fields or broaden this list.

### Work explicitly deferred after acknowledgment

The synchronous request must not perform or wait for:

- full-object download or full-byte SHA-256 computation;
- byte sniffing, decompression, trusted decode, dimension extraction, hostile
  metadata handling, malware or polyglot analysis, or media-safety corpus work;
- exact-byte or near-duplicate classification;
- quality or private AI assessment;
- menu, offering, truth, or semantic association resolution beyond preserving
  the restaurant's immutable instruction;
- enhancement, repair, crop, derivative, or destination-variant generation;
- caption, alt text, filename, hashtag, SEO, or copy preparation;
- provider submission, model inference, or any chargeable work;
- package construction, Ready validation, Team review, or Client approval; or
- connection, scheduling, publishing, messaging, review reply, advertising,
  website, listing, menu, or other external action.

Those operations require the durable outbox and browser-independent stage graph.
Moving any of them back into the acknowledgment request is a contract
regression, even if a fast fixture makes the request appear responsive.

### Result classes and lost acknowledgment

Every synchronous invocation resolves to one of these semantic results:

- **accepted** — the atomic transaction committed and the exact receipt is
  returned. This is the only Upload Complete result.
- **accepted_replay** — the same authorized request returns the same accepted
  receipt and is equivalent to `accepted` without new side effects.
- **stored_pending_intake** — the matching original is authoritatively observed
  but the atomic intake has not committed. This is not Upload Complete; Veroxa
  owns retry and reconciliation for the same session.
- **reconciling** — Storage or transaction outcome is uncertain or another
  bounded server owner is resolving it. The Client uses the same status handle
  and does not create a new upload intent automatically.
- **conflict** — the key, request, tenant, actor, session, object, generation, or
  immutable binding disagrees. The route fails closed and preserves evidence;
  it never guesses which value is authoritative.
- **expired_empty** or **cancelled_empty** — the existing Task 10 terminal
  receipt is returned only after its required absence proof. A new deliberate
  upload requires a new intent.
- **needs_attention** — ordinary bounded recovery cannot safely accept or reject
  the attempt. It remains a durable owned exception and never becomes success
  by timeout.

Transport status maps to these semantic results but does not define them. A
timeout, disconnected client, malformed gateway response, or lost response is
an unknown observation by the caller. It triggers an authoritative status read
and same-binding reconciliation; it never authorizes a new key, duplicate
registration, deletion, or a success claim.

### Bounded latency, resource, and side-effect budget

From the Task 22 authoritative Storage-complete observation to the committed
accepted receipt, the Task 12 budget remains p95 at most 3 seconds, p99 at most
10 seconds, and no healthy attempt above 15 seconds. A slow database, lock wait,
or uncertain Storage observation must return or persist a non-accepted
reconcilable state rather than extend the request with downstream work or claim
success.

The synchronous path has:

- no full-object egress or decode;
- no model, provider, publishing, or other external call;
- no chargeable semantic work;
- bounded tenant-scoped reads and one atomic registration transaction;
- one winner under concurrent first use, with every loser returning or reading
  that same result; and
- exactly zero duplicate originals, intake or rights records, instructions,
  outbox jobs, audit roots, charges, packages, or Ready transitions.

Load shedding may stop new admission before Storage transfer, but it cannot
discard or falsely fail a session whose bytes exist or may exist. After possible
Storage completion, backpressure becomes `stored_pending_intake`,
`reconciling`, or `needs_attention` with a durable recovery owner.

### Privacy, observability, and task boundary

Safe telemetry records contract and policy version, opaque correlation
identity, semantic result, server timestamps, bounded phase durations, replay
or conflict class, and recovery ownership. It excludes media bytes, private
paths, signed URLs, tokens, credentials, emails, raw object metadata, raw
request bodies, rights notes, and provider payloads.

Task 20 changes only this source contract. It does not choose Task 21–33 field
schemas or algorithms, author a migration or API, change Storage or RLS,
process media, mutate Momo or production data, run a provider, create spend,
merge, deploy, publish, or schedule. Any implementation may strengthen
fail-closed validation but cannot add synchronous media processing or move
Upload Complete before the accepted receipt.

## Task 21 locked immutable object binding contract

This section fixes the identity and immutability boundary for the private stored
original observed by the Task 20 synchronous path. It is a source design
contract, not a claim that the current route, schema, policies, or Storage
objects already implement it.

### Canonical stored-original binding

Each upload intent reserves exactly one server-issued, tenant-scoped
**object-binding identity** before transfer begins. That immutable record binds:

- the contract and object-binding schema versions;
- the authorized restaurant tenant, upload intent, upload session, and actor
  identity captured by the session;
- one private bucket identity and one normalized server-issued object key;
- one never-recycled stored-original identity;
- the expected declared byte-length and allowed declared MIME envelope;
- the upload method and non-overwrite requirement;
- the authoritative object generation or version identity when the Storage
  interface supplies one; and
- after Task 22 observation, the exact provider object identity or row identity,
  observed byte length, observed content type, opaque entity tag and other
  supported observation tokens, plus the server observation time.

The bucket and object key are coordinates, not byte identity. A generation,
version, or equivalent immutable observation must distinguish the accepted
object from every possible replacement at the same coordinates. If the Storage
interface does not expose a stable provider generation, Veroxa defines the
reserved key as a single logical generation: the key is globally unique for
that tenant and intent, overwrite is forbidden at every application path, and
the first accepted Task 22 observation is pinned as the generation evidence.
Any inability to prove that non-overwrite invariant is a conflict, not
permission to accept by bucket and key alone.

A later full-byte digest belongs to asynchronous verification and duplicate
classification. Until it exists, declared size, content type, object metadata,
and entity tag are observation evidence only. In particular, an entity tag is
treated as an opaque provider token, never assumed to be a full-object MD5 or
other content digest. No filename, extension, browser hash, signed URL, upload
URL, upload progress event, or client-returned Storage payload may define the
stored original.

### Write-once transfer and collision rules

Original upload paths are write once:

- upload creation uses the non-upsert behavior; no Client, Team, normal server,
  worker, reconciler, or service pathway may set an overwrite or upsert option
  for an original;
- the server issues a fresh unguessable key for each new deliberate upload
  intent; a key is never recycled after expiry, cancellation, failure,
  quarantine, disposition, or deletion;
- authenticated Storage policy grants creation only in the exact authorized
  tenant namespace and grants no update path for originals;
- later privileged code must independently enforce the same original-update
  denial even when a service credential bypasses RLS;
- an existing-key, competing-completion, provider-lock, or generation mismatch
  is a durable conflict that preserves both the session and observation
  evidence; it is never resolved by overwriting, renaming in place, deleting
  possible bytes, or choosing the last writer; and
- retries may resume the one authorized transfer mechanism or reconcile the
  same binding, but may not open another upload URL to the same key with
  overwrite semantics.

For concurrent uploads to one reserved key, only the first provider-authorized
non-overwrite completion may become observable. Every losing or ambiguous
caller converges through the same session status and Task 22 observation.
Concurrency never creates two accepted generations for one object binding.

### Replay, mismatch, and registration

The Task 9 idempotency binding includes the object-binding identity and its
canonical request hash. An exact authorized replay returns the same reservation,
coordinates, state, and—after acceptance—the same stored-original and intake
identities. A new deliberate upload uses a new intent, session, object binding,
and key even when its bytes later prove identical.

Before Task 23 may register intake, the atomic transaction must compare the
locked tenant, intent, session, object-binding identity, bucket, key, generation
evidence, and exact Task 22 observation. Every field must agree with the
server-owned reservation. Missing, foreign, stale, cancelled, already disposed,
or mismatched evidence produces `conflict`, `reconciling`, or another
non-accepted Task 20 result. The transaction never guesses a generation, binds
the newest object at a path, repairs a mismatch by mutation, or treats eventual
listing results as authoritative.

An accepted intake pins the complete canonical object-binding snapshot as
immutable original lineage. Subsequent rights, association, processing,
artifact, package, Ready, and Team-decision records reference that identity;
they do not copy coordinates into a new source of truth or silently follow a
replacement path.

### Authorization, privacy, and lifecycle

The object key is derived only by trusted server code from opaque components
inside the authorized restaurant namespace. Client input cannot choose a
bucket, tenant prefix, another session's key, or a generation. Authorization is
checked before any existence-sensitive lookup and again at durable
registration. Foreign and nonexistent bindings have indistinguishable
Client-safe failures.

Private coordinates, provider object IDs, upload URLs, entity tags, raw
metadata, observation tokens, checksums, and generation values remain internal.
Client responses and routine telemetry expose only opaque status handles and
sanitized semantic states. Audit events may record opaque binding and
correlation identities, policy version, result class, and server timestamps but
must not record paths, signed URLs, bytes, raw metadata, account data, tokens,
or credentials.

Session expiry, cancellation, lost acknowledgment, registration failure, or
processing failure does not authorize deletion, overwrite, reuse, relocation,
or public exposure of possible bytes. Retention, quarantine, legal hold,
rights invalidation, and eventual disposition remain separate versioned
authority. Any disposition must recheck the exact stored-original identity and
generation and preserve the required tombstone and audit evidence.

### Acceptance and task boundary

Task 21 is satisfied only when the source contract fixes all three invariants:

1. one tenant-scoped object-binding identity deterministically names the exact
   private original generation and records a complete versioned binding
   envelope;
2. non-overwrite, collision, concurrency, replay, and mismatch behavior
   converge without replacing or ambiguously rebinding possible bytes; and
3. registration, authorization, privacy, audit, retention, and downstream
   lineage preserve that identity without granting any external action.

Task 22 defines how Storage completion and the exact observation tokens are
authoritatively obtained. Tasks 23–28 define atomic registration and its
dependent lineage; Task 29 defines duplicate-byte policy; Tasks 31–33 define
cleanup, recovery, authorization, and isolation. Later implementation tasks
must prove the privileged non-overwrite guard as well as RLS and authenticated
policy behavior.

Task 21 changes only this source contract. It creates no object, schema, policy,
migration, upload URL, provider operation, production read or write, Momo
recovery, deletion, merge, deployment, publication, or schedule. No tracker,
Storage response, or object binding grants any such authority.

## Task 22 locked storage-complete observation contract

This section fixes how trusted server code proves that the exact Task 21 private
original has completed Storage transfer. It is a source design contract, not a
claim that the current route, schema, policies, catalog rows, or objects already
implement it.

### Authoritative observation boundary

A signed upload response, browser progress or success event, closed request,
resumable-upload offset, object-list result, downloadable URL, CDN response,
filename, or client-returned metadata is not authoritative Storage completion.
Those signals may trigger reconciliation, but they cannot satisfy the Task 20
accepted-receipt boundary.

Only an authenticated trusted server or reconciler may observe completion. It
must first authorize the exact tenant, intent, session, and Task 21
object-binding identity, then perform an existence-sensitive point observation
for the reserved private bucket and exact normalized object key. Prefix listing,
eventually consistent enumeration, client-selected coordinates, or selection of
the newest row at a path is forbidden.

The observer must reconcile both the provider object and the authoritative
Storage catalog row used by Veroxa. An accepted observation is one immutable,
versioned record that binds:

- the contract and observation-policy versions;
- the authorized tenant, intent, session, object-binding, and stored-original
  identities;
- the exact private bucket identity and normalized server-issued object key;
- the stable provider object or catalog-row identity, when exposed;
- the observed byte length and normalized observed content type;
- every available provider generation, version, checksum, entity-tag, or
  equivalent opaque observation token;
- the provider/catalog creation and update tokens needed to detect change,
  treated as evidence rather than trusted client time;
- the server-authoritative UTC observation time and observation deadline; and
- the method and result class used to establish the observation.

Entity tags and provider checksum fields are opaque comparison tokens. They are
never assumed to be a full-object MD5, SHA, or other byte digest unless a later
verification task independently proves the provider's exact algorithm and
scope. A signed URL, upload URL, object key, or catalog row alone is not byte
identity.

Supabase Storage does not provide S3 object versioning. Therefore the Task 21
logical generation is proved only by the never-recycled unique key,
non-upsert/non-overwrite enforcement, and the first complete accepted
observation pinned to that binding. Veroxa must not invent, infer, or default a
generation value. If the no-overwrite invariant cannot be proved, the result is
a conflict.

### Observation state and acceptance

The server-owned observation state is monotonic:

'unobserved -> observing -> observed'

An uncertain or inconsistent attempt moves to 'reconciling'; a proven
invariant violation moves to 'conflict'; absence after the server-owned
deadline moves to 'missing_after_deadline'. None of those non-accepted states
may be presented as Upload Complete. A later authorized reconciliation may move
'reconciling' or 'missing_after_deadline' to 'observed' only after all original
acceptance predicates are freshly proved. 'conflict' requires explicit later
repair authority and is never auto-selected away.

'observed' requires one point-in-time read in which all of the following agree:

1. the reservation is active and the tenant, intent, session, object-binding,
   bucket, key, and logical generation match the locked Task 21 envelope;
2. the exact catalog/provider identity is present and stable across the
   observation;
3. observed byte length is positive, within the admitted limit, and exactly
   equals the server-locked declared byte length when that length is part of
   the reservation;
4. the normalized observed content type remains inside the server-locked
   allowed declared MIME envelope;
5. all provider-supported observation tokens required by the current policy
   are present and internally consistent; and
6. the complete immutable observation record commits durably before an
   accepted intake receipt can be returned.

The observation is deliberately lightweight. It does not download the full
object, compute the canonical content digest, decode media, scan payloads,
extract metadata, classify duplicates, assess quality, transform artifacts,
invoke AI, create Ready packages, or perform any external action. Those
operations remain browser-independent asynchronous work after durable intake.

### Replay, concurrency, and lost acknowledgment

Observation is idempotent on the Task 21 object-binding identity and canonical
request hash. An exact authorized replay returns the same committed observation
or current non-accepted state. It never creates a second accepted observation,
changes the pinned tokens, or opens a replacement upload.

Concurrent observers use one atomic compare-and-set boundary. At most one
complete observation becomes the accepted immutable record; every other caller
re-reads and converges on that record or on the same durable conflict. A timeout
or lost response leaves the server-owned state intact, and the client or worker
resumes the same session/status handle rather than generating a new key,
binding, or upload.

If a catalog row exists without provable object completion, possible bytes
exist without a matching row, required metadata is incomplete, tokens change
during observation, the row identity changes, size or type mismatches, an
existing object predates the reservation, or two candidate identities appear,
the observer records 'reconciling' or 'conflict'. It must not overwrite,
upsert, rename, copy, delete, relocate, expose, redownload for acceptance, or
choose the most recent candidate.

### Missing and ambiguous results

Authorization is evaluated before any Storage lookup so foreign and nonexistent
bindings remain indistinguishable to the client. Provider responses whose
permission and existence meanings overlap are mapped to one sanitized
non-accepted status; raw status codes and existence detail remain internal.

The server controls a bounded observation deadline, retry count, exponential
backoff, and jitter. Retries repeat the exact point observation for the same
binding. They do not use prefix listing as a fallback and do not extend the
deadline from client clocks. Before the deadline, a missing or transient result
remains 'reconciling'. After the deadline it becomes
'missing_after_deadline', preserving the reservation and all uncertainty
evidence for Task 31–32 recovery. Possible bytes are never deleted merely
because the observation deadline elapsed.

A later observation after timeout must reauthorize the tenant and binding,
re-read every required token, and atomically reconcile the existing record.
It cannot convert a genuine mismatch into acceptance or rewind a more
authoritative state.

### Privacy, audit, and downstream handoff

Client responses contain only an opaque intake/status handle and a simple
semantic result. They never reveal private bucket names or keys, provider object
or row identities, generation/version values, entity tags, checksums, raw
metadata, signed URLs, tokens, account data, or cross-tenant existence.

Sanitized audit evidence may record opaque correlation and binding identities,
policy version, semantic transition, bounded timing, retry class, and
server-authoritative timestamps. Sensitive Storage coordinates and raw provider
payloads remain out of routine logs and tracker evidence.

Task 23 may consume only the complete committed Task 22 observation bound to the
same authorized reservation. It must compare the entire immutable snapshot
inside the atomic registration transaction; it may not re-derive identity from
a path, trust a client copy, or silently accept changed tokens. Downstream
records reference the resulting stored-original identity rather than copying
Storage coordinates into another source of truth.

### Acceptance and task boundary

Task 22 is satisfied only when the source contract fixes all three invariants:

1. Storage completion is established by one authorized exact-key point
   observation whose complete versioned tokens match the immutable Task 21
   binding and commit before acknowledgment;
2. replay, concurrency, timeout, lost acknowledgment, absence, incomplete
   metadata, and mismatch converge deterministically and fail closed without
   overwriting, rebinding, deleting, or exposing possible bytes; and
3. observation remains lightweight and private: full-byte verification,
   digesting, decoding, duplicate policy, processing, Ready work, and every
   provider or external action stay outside the synchronous boundary.

Task 23 defines the atomic durable registration transaction. Tasks 29 and 31–33
define duplicate policy, cleanup, recovery, authorization, and isolation.
Later implementation tasks must prove the exact point lookup, no-overwrite
guard, atomic observation persistence, privacy behavior, and bounded
reconciliation under authenticated production-parity tests.

Task 22 changes only this source contract. It creates no object, schema, policy,
migration, upload URL, provider operation, production read or write, Momo
recovery, deletion, merge, deployment, publication, or schedule. No observation
record or tracker state grants any such authority.

## Task 23 locked atomic durable registration transaction contract

This section fixes the single database transaction that converts the exact
authorized Task 21 stored-original binding and complete Task 22 observation into
one recoverable accepted intake. It is a source design contract, not a claim
that the current route, schema, RPC, grants, policies, or production database
already implement it.

### Transaction boundary and commit result

The registration operation is one versioned, server-owned database function
invoked only after the Task 20 route has authenticated the actor, resolved the
canonical Task 9 idempotency binding, and obtained the complete Task 22
observation. One invocation either commits every required durable intake effect
or commits none of them.

A successful transaction commits one internally consistent registration graph:

- the upload session's monotonic transition to `accepted`;
- the immutable stored-original lineage pinned to the complete Task 21 binding
  and Task 22 observation;
- the one versioned rights record required by Task 24;
- the one immutable restaurant-association instruction required by Task 25;
- the one Client-safe accepted ingestion receipt required by Task 26;
- the one initial browser-independent processing outbox job required by Task 27;
  and
- the one correlated registration and audit root required by Task 28.

Tasks 24–28 define those records' complete field, state, retention, and privacy
contracts. Task 23 does not choose their schemas in advance. It fixes the
non-negotiable rule that once those records are required for acceptance, none
may exist as a partial substitute and no accepted session may commit without all
of them.

The function returns the exact committed receipt identity and semantic result
from the same transaction. HTTP success, a generated identifier, an attempted
insert, a queued callback, a Storage row, or a later read that cannot be bound to
that commit is not durable acceptance.

### Canonical input and server-owned authority

The registration call receives only opaque identities and a versioned canonical
request hash. Inside the transaction, trusted database state supplies and locks
all authoritative values. Client input cannot choose or repair a tenant,
restaurant, bucket, object key, logical generation, provider token, actor,
rights owner, association target, receipt, outbox identity, audit identity, or
accepted timestamp.

Before writing, the transaction freshly proves all of the following:

1. the authenticated actor is non-null, is still the session-bound actor, and
   still has the exact active Client authority for the restaurant tenant;
2. the locked tenant, upload intent, session, idempotency identity, request hash,
   contract version, and policy version agree;
3. the session is eligible under server UTC and is not accepted under a
   different binding, cancelled, expired-empty, disposed, quarantined, or
   terminally conflicted;
4. the Task 21 object-binding identity, private bucket, normalized key,
   stored-original identity, logical generation, declared size and allowed MIME
   envelope agree with the reservation;
5. the complete committed Task 22 observation belongs to that same reservation,
   is `observed`, is immutable, and every required provider/catalog identity,
   size, type, generation, entity-tag, checksum, creation/update token, policy
   version, and server timestamp agrees exactly; and
6. every required Task 24–28 input is present, version-compatible, tenant-bound,
   and eligible for one atomic commit.

Authorization is checked before existence-sensitive application lookups and
again inside the transaction. The function derives authority from authenticated
database context and current membership state, never from a client-supplied
tenant or mutable user metadata. Foreign, missing, and unauthorized bindings
remain indistinguishable in Client-safe results.

### Locking, uniqueness, and write order

The future implementation must use database-enforced uniqueness and a stable
lock order, not timing, application memory, or last-writer-wins behavior. It
locks the canonical tenant/idempotency binding, upload intent, session, object
binding, and observation in a documented deterministic order before it attempts
dependent writes. If more than one row must be locked at one level, rows are
ordered by their immutable identifier.

Unique constraints are the final concurrency authority for the one accepted
registration, stored-original binding, receipt, rights record, association
instruction, initial outbox job, and audit root. Application checks may improve
errors but cannot replace those constraints. No insert uses upsert semantics
that could rewrite immutable evidence, silently adopt a conflicting row, or
change the winner.

The transaction performs writes in this dependency order:

1. validate and pin the locked registration identity and complete observation;
2. create or resolve the one immutable intake and stored-original lineage;
3. create the required rights and association records;
4. create the accepted receipt, initial outbox job, and correlated audit root;
5. transition the session to `accepted` with the receipt identity and
   server-authoritative commit time; and
6. return the committed immutable identities.

Any exception, constraint conflict that is not an exact replay, failed
authorization recheck, changed observation token, missing dependency, lock
timeout, deadlock, serialization failure, or statement timeout aborts the whole
transaction. The caller may retry only the same canonical binding under the
bounded Task 30 reconciliation policy; it never widens a transaction timeout,
changes an idempotency key, deletes possible bytes, or treats an unknown commit
outcome as failure or success.

### Exact replay, concurrency, and lost acknowledgment

The canonical uniqueness scope is the Task 9 tenant-scoped idempotency identity
plus its immutable request hash and Task 21 object binding. The resulting
registration identity and all dependent identities are server-owned and stable.

- An exact authorized replay of a committed registration returns the same
  intake, stored-original, receipt, rights, instruction, outbox, audit, and
  accepted-session identities without any new write or work.
- The same idempotency identity with a different tenant, actor, intent, session,
  request hash, object binding, observation, rights envelope, or association
  instruction is a durable conflict. It cannot be repaired by selecting either
  request.
- Concurrent first-use calls have one database winner. Every loser re-reads the
  winner and returns it only if the full canonical binding matches; otherwise it
  returns the same sanitized conflict.
- A timeout, dropped connection, or lost response is an unknown caller
  observation. Status read and same-binding replay determine whether the
  transaction committed. Neither the browser nor a worker creates a replacement
  intake or outbox job.
- A transaction that did not commit leaves the session and already stored
  original in a non-accepted recoverable state such as
  `stored_pending_intake`, `reconciling`, or `needs_attention`. It does not
  falsely mark the transfer empty and does not authorize deletion.

A replay never re-runs the initial processing work. Task 27 outbox ownership and
later worker retries remain separately idempotent.

### Function security and isolation contract

The implementation task must expose only the narrow registration function
needed by the trusted server path. Direct mutation of its protected tables by
`anon` or `authenticated` is denied. If the function uses
`security definer`, it has an explicit safe `search_path`, schema-qualified
objects, a least-privilege owner, revoked default `public` execution, and exact
role grants. It does not expose a service-role credential to the browser or make
a privileged client the authorization source.

RLS and table privileges remain defense-in-depth around Client-safe read models,
and the function performs its own current tenant and actor checks even when its
owner can bypass RLS. An authenticated token alone, stale JWT membership, an
opaque identifier, or possession of a receipt handle is insufficient. Task 33
defines the complete authorization and isolation matrix; Task 36 must prove the
function and grants implement this contract.

Routine output and telemetry include only opaque correlation identities,
contract/policy versions, semantic result, replay or conflict class, bounded
phase duration, and server timestamps. They exclude private paths, signed URLs,
Storage identities or tokens, raw metadata, rights notes, request bodies,
account data, credentials, media bytes, and cross-tenant existence.

### Work excluded from registration

The transaction performs no Storage write, object overwrite, full-byte download,
digest, decode, media-safety work, duplicate classification, quality assessment,
AI call, transformation, package or Ready construction, Team decision,
provider operation, chargeable action, publication, scheduling, message, review
reply, website change, or other external action. It enqueues only the one
internal durable work identity defined by Task 27; transaction commit is not
evidence that any asynchronous work ran.

Session acceptance is not media verification, Ready, Approval, or publication.
The original remains private and governed by later rights, retention,
quarantine, recovery, and disposition authority.

### Acceptance and task boundary

Task 23 is satisfied only when the source contract fixes all three invariants:

1. one database transaction commits the accepted session, immutable original
   lineage, rights, restaurant instruction, ingestion receipt, initial outbox
   work, and audit correlation together, or commits none of them;
2. exact replay, concurrency, timeout, and lost acknowledgment converge on one
   immutable registration graph while any mismatch fails closed without
   overwrite, duplicate work, partial acceptance, or deletion; and
3. current tenant authorization, deterministic locking, database uniqueness,
   function hardening, observation immutability, privacy, and the asynchronous
   boundary are preserved without granting product, production, provider, or
   external-action authority.

Tasks 24–28 now define the dependent record contracts. Tasks 29–33 define
duplicate policy, retry, cleanup, recovery, authorization, and isolation. Tasks
34–38 author the schema, state, RPC, outbox, and policies; those implementation
tasks must prove atomic rollback, exact replay, concurrent convergence,
least-privilege grants, RLS behavior, and sanitized errors.

Task 23 changes only this source contract. It applies no migration, creates no
database row, function, grant, policy, Storage object, upload URL, provider
operation, production read or write, Momo recovery, deletion, merge, deployment,
publication, or schedule. No transaction design, tracker state, or accepted
receipt grants any such authority.

## Task 24 locked durable rights registration contract

This section fixes the durable rights instruction that Task 23 must commit with
one accepted intake. It is a source design contract, not a claim that the current
route, schema, RPC, grants, policies, or production database already implement
it. A rights record governs permitted use of one exact media lineage; it is not
tenant authority, ownership proof beyond its evidence, Team approval, publishing
consent, or deletion authority.

### Canonical identity and immutable binding

Each accepted intake has one current versioned rights instruction whose
server-owned identity is distinct from the upload intent, session, stored
original, intake, media asset, receipt, and any later content package. The
canonical Task 9 rights-registration key binds all of the following:

- the exact tenant and restaurant;
- the accepted intake and immutable stored-original identity;
- the Task 21 logical generation and complete Task 22 observation identity;
- the authenticated submitting actor and actor-authority class;
- the normalized rights envelope and its schema and policy versions; and
- the instruction version and canonical content hash.

A rights instruction never derives authority from a filename, byte digest,
Storage coordinate, caption, image contents, prior media, similarity match,
restaurant name, mutable profile metadata, Team assumption, browser state, or
possession of an opaque identifier. Identical bytes may have different valid
rights histories under separate authorized intents, tenants, or grants; no
rights record may be copied or inferred across them.

The initial instruction is written inside the Task 23 transaction. The accepted
session, intake, stored original, receipt, association instruction, outbox work,
and audit root cannot commit if the required rights envelope is missing,
malformed, ambiguous, ineligible, or bound to another lineage. A later read,
asynchronous callback, or best-effort repair cannot stand in for that atomic
commit.

### Required normalized rights envelope

The durable record contains only structured, versioned facts needed to enforce
rights. Server-owned fields include the opaque instruction identity, tenant,
restaurant, intake, stored-original identity and logical generation, instruction
version, state, canonical hash, schema and policy versions, authorizing actor
identity and authority class, server receipt and effective times, correlation
identity, and any exact predecessor instruction.

The normalized submitted envelope records:

1. a bounded provenance class such as restaurant-created, restaurant-owned,
   licensed, commissioned, or other explicitly supported authority basis;
2. the submitting actor's affirmative attestation under the exact displayed
   attestation version;
3. the granted private-use scopes, beginning with storage, technical
   verification, safe transformation, internal assessment, package preparation,
   and internal Team review only when each is explicitly allowed by policy;
4. any structured restriction needed for enforcement, including allowed use
   class, attribution requirement, territory, effective interval, channel or
   destination limit, sublicensing prohibition, or other supported constraint;
5. the server-authoritative time the instruction was received and the exact
   policy version that interpreted it; and
6. a safe evidence classification and opaque evidence reference when separately
   supplied, never raw evidence bytes, private paths, signed URLs, account data,
   or free-form secrets.

Unsupported, contradictory, unbounded, expired, future-effective, or
unparseable terms fail closed. Free-form text may be retained as separately
protected evidence for authorized review, but it never silently expands a
machine-enforced scope. Absence of a restriction is not permission for a public,
provider, advertising, website, review-reply, message, scheduling, or publishing
action.

### Minimum grant and external-action separation

The initial supported grant is deliberately narrow. It may authorize private
retention of the exact original and private Veroxa work needed to prepare an
internal Ready package. Connected platforms are not prerequisites for this
grant, and no provider connection or public destination is consulted during
registration.

The durable intake rights instruction never by itself authorizes:

- Team approval or restaurant business-truth changes;
- publication, scheduling, messaging, review replies, advertising, website
  writes, provider uploads, or any other external action;
- reuse for another tenant, restaurant, campaign, upload intent, or media
  lineage;
- sale, sublicensing, model training, biometric inference, or any purpose not
  explicitly supported by the active policy; or
- byte deletion, derivative deletion, legal disposition, or removal of audit
  history.

Every later package build, Ready transition, Team decision, and separately
authorized external action must bind and freshly recheck the exact current rights
instruction identity and version. A valid private-processing grant is necessary
for those private stages but is never sufficient authority for an external
write.

### Append-only version and state model

Rights history is append-only. A committed instruction is never edited,
overwritten, broadened by upsert, or reassigned to another lineage. Supported
change creates one new immutable version that names the exact predecessor and
records a server-owned transition reason and time.

The semantic states are:

- `active` — the exact current instruction permits only its normalized scopes;
- `restricted` — private use is limited by one or more enforceable terms;
- `revoked` — further governed use is disabled from the server-effective
  revocation time;
- `expired` — the bounded grant is no longer effective under server UTC; and
- `conflicted` — contradictory, stale, mismatched, or otherwise uncertain
  evidence blocks governed use pending an authorized resolution.

Only an authorized restaurant Client actor may submit or narrow its restaurant's
rights instruction through the supported path. Team and workers may flag an
exception, but they cannot invent, repair, broaden, reactivate, or replace the
restaurant's grant. A server controller may apply a separately authorized legal
or policy restriction, but it cannot convert a restriction into broader
restaurant consent.

A narrowing, revocation, expiry, or conflict takes effect through a new
append-only version. Reactivation requires a new authorized instruction and
never erases the disabled history. Server UTC, not a browser clock or client
timestamp, determines effective ordering.

### Revocation and downstream invalidation

Every governed stage rechecks the current instruction before claim, before a
chargeable or irreversible step, and before committing its output. A rights
change races safely with in-flight work:

- work that has not committed stops before governed use;
- a committed private artifact remains in its immutable lineage but loses
  eligibility for further use when its bound rights version is no longer valid;
- any assessment, derivative, content package, or Ready version bound to a stale
  or invalid instruction is append-invalidated and cannot be approved or used;
- a concurrent Ready or Team decision succeeds only if the same current rights
  version is locked and still eligible at commit; and
- no worker retries, replaces, republishes, or creates provider work to compensate
  for invalidation.

Revocation, expiry, restriction, conflict, Team rejection, duplicate
classification, or session cleanup does not delete bytes. The original and
rights history remain private and tenant-scoped; use is disabled and the lineage
enters the applicable quarantine or Needs Attention path until later retention,
hold, recovery, and disposition tasks supply separate exact authority.

### Replay, concurrency, and mismatch behavior

An exact authorized replay of the same rights-registration key and canonical
envelope returns the same instruction identity, version, state, and hash without
a new row or side effect. Concurrent first-use calls have one database winner;
every loser returns that winner only after the full tenant, intake, lineage,
actor-authority class, envelope, versions, and hash match.

The same key with a different tenant, intake, original generation, actor,
authority class, provenance basis, scope, restriction, evidence classification,
attestation version, policy version, or canonical hash is a durable conflict. It
fails closed and cannot be resolved by selecting the earlier, later, broader, or
more permissive request. Timeout or lost acknowledgment is reconciled by exact
same-binding read and replay; it never creates a replacement instruction or
silently mutates the accepted intake.

A version transition also has one tenant-scoped semantic idempotency binding to
its exact predecessor, normalized new envelope, reason, actor authority, and
policy version. Duplicate transition attempts converge; stale-predecessor and
branching histories fail closed.

### Authorization, isolation, and privilege boundary

Before existence-sensitive lookup and again inside the Task 23 transaction, the
server proves that the authenticated actor is current, non-null, session-bound,
and authorized for the exact restaurant tenant. Mutable client claims, stale JWT
metadata, an email address, an opaque intake or receipt handle, or Team access
cannot supply that proof. Foreign, absent, and unauthorized records remain
indistinguishable in Client-safe results.

Future implementation must deny direct protected-table mutation to `anon` and
`authenticated`. Any security-definer function uses a least-privilege owner,
an explicit safe `search_path`, schema-qualified objects, revoked default
`public` execution, exact role grants, deterministic locking, and database
uniqueness. RLS remains defense in depth for every Client-safe read model, while
the privileged function independently checks the current tenant and actor even
if its owner can bypass RLS.

Neither service-role access nor the registration function may be exposed to the
browser. Task 33 defines the complete authorization and isolation matrix; Tasks
34, 36, and 38 must prove the schema, RPC, grants, RLS, and negative
cross-tenant behavior implement this contract.

### Privacy, observation, and audit

Client-safe receipts expose only the semantic rights state, safe scope summary,
instruction version, effective status, and opaque reconciliation identity needed
for the restaurant's own intake. They do not expose internal actor identifiers,
private evidence references, object coordinates, provider tokens, signed URLs,
raw attestations, restriction notes, policy internals, account data, or another
tenant's existence.

Sanitized audit events record the opaque instruction and correlation identities,
semantic transition, authority class, schema and policy versions, canonical
hash, replay or conflict class, bounded phase timing, and server timestamps.
Protected evidence and full rights history remain accessible only to exact
authorized roles. Routine logs and public tracker evidence contain no private
paths, raw evidence, customer data, credentials, media bytes, or free-form rights
text.

### Acceptance and task boundary

Task 24 is satisfied only when the source contract fixes all three invariants:

1. every accepted intake atomically receives one immutable, tenant-scoped,
   versioned rights instruction bound to the exact actor authority, original
   lineage, normalized grant and restrictions, policy version, and canonical
   hash;
2. replay, concurrency, timeout, version transition, revocation, expiry, and
   conflict converge append-only while stale or mismatched rights fail closed and
   immediately prevent or invalidate governed downstream use without deleting
   bytes or rewriting history; and
3. the default grant remains private-processing-only, every stage rechecks the
   exact current version, authorization and RLS stay fail closed, evidence stays
   private, and no rights record grants Team approval, publication, provider,
   deletion, or other external-action authority.

Task 25 defines the separate immutable restaurant-association instruction. Tasks
29–33 define duplicate policy, retry, cleanup, recovery, authorization, and
isolation. Tasks 34, 36, and 38 author and prove the schema, registration RPC,
grants, and policies; later processing and Ready tasks must bind and recheck the
exact current rights version.

Task 24 changes only this source contract. It applies no migration, creates no
database row, function, grant, policy, Storage object, provider operation,
production read or write, Momo recovery, deletion, merge, deployment,
publication, or schedule. No rights instruction, tracker state, or Ready package
grants any such authority.


## Task 25 locked restaurant association instruction contract

This section fixes the durable restaurant-association instruction that Task 23
must commit with each accepted intake. It is a source design contract, not a
claim that the current route, schema, RPC, grants, policies, restaurant profile,
menu, or production database already implement it. The instruction records what
the restaurant authorized Veroxa to associate with one exact media lineage; it
does not prove a dish, ingredient, offering, campaign, caption, business fact,
or external destination by itself.

### Separate identity and immutable binding

Each accepted intake receives exactly one initial restaurant-association
instruction with a server-issued identity distinct from the upload intent,
session, object binding, stored original, intake, media asset, rights
instruction, receipt, outbox work, and any later assessment or content package.
The immutable association key binds:

- the exact tenant and restaurant;
- the accepted intake and immutable stored-original identity and logical
  generation;
- the complete Task 22 Storage observation identity;
- the exact Task 24 rights-instruction identity and version current at commit;
- the authenticated submitting actor and current restaurant authority class;
- the association mode, normalized target envelope, schema and policy versions;
- the referenced restaurant-truth snapshot and target version when a target is
  supplied; and
- the instruction version and canonical content hash.

The initial instruction is committed inside the Task 23 transaction. The
accepted session, intake, original lineage, rights, receipt, outbox work, and
audit root cannot commit if the required association envelope is missing,
malformed, unauthorized, internally contradictory, or bound to another tenant,
restaurant, intake, original generation, actor, rights version, or truth
snapshot.

Association identity never comes from a bucket or object key, filename,
extension, folder, caption, browser field label, EXIF data, image pixels,
similarity score, byte duplicate, prior upload, prior Team decision, restaurant
name, account email, URL, mutable profile field, or possession of an opaque
identifier. Identical bytes may have different valid association histories under
separate authorized intakes; an association is never copied across them.

### Required initial modes

Registration accepts only one explicit normalized initial mode:

1. 'unassociated' — the restaurant supplied authorized media without binding it
   to a specific verified offering, menu item, category, event, campaign, or
   other business-truth target; or
2. 'restaurant_supplied_candidate' — the authorized Client supplied one
   supported target reference that resolves, at commit, inside the same
   restaurant tenant and exact current verified-truth snapshot.

The 'unassociated' mode is a valid durable instruction, not missing data, an
error, or permission to guess. It allows ordinary private media verification,
neutral visual assessment, safe enhancement, and generic preparation only to
the extent permitted by the exact current rights instruction and later stage
contracts. It cannot authorize dish-specific, ingredient-specific,
current-offering, price, availability, promotion, location, or other restaurant
claims.

A restaurant-supplied candidate records the supported target type, opaque target
identity, exact target version, verified-truth snapshot identity and hash, actor
authority, server receipt time, instruction schema and policy versions, and
canonical association hash. The target must be active, tenant-local, supported
by policy, and safe to disclose to the submitting actor. A label alone is not a
target identity. Free-form text may be retained as protected context for later
authorized review but cannot become verified business truth or silently widen
the machine-enforced association.

No initial mode may claim 'system_verified', 'Team_verified',
'content_confirmed', or equivalent authority. Later visual analysis may propose
a candidate with uncertainty, but it cannot rewrite the restaurant instruction
or promote inference to restaurant truth. Task 63 defines later association
reconciliation and must preserve this authority boundary.

### Truth-snapshot and claim boundary

A target association binds one exact version of restaurant-verified truth. The
instruction does not copy mutable display text as authority. Downstream work
must resolve the bound opaque target and recheck:

- the same tenant and restaurant;
- the exact instruction and target versions;
- the current effective restaurant-truth snapshot;
- the target's active and supported state;
- the current Task 24 rights version and allowed private-use scope; and
- any restriction, uncertainty, or invalidation recorded after intake.

If the bound target changes, is removed, becomes stale, conflicts with current
restaurant truth, or can no longer be resolved, the existing instruction remains
immutable evidence but loses eligibility for target-specific claims. Downstream
target-specific preparation stops or enters a sanitized association exception.
Neutral private processing may continue only when separately allowed by the
current rights instruction and applicable stage policy.

Veroxa may derive non-business visual observations such as dominant colors,
composition, presence of food-like content, orientation, focus, or quality.
Those observations remain evidence-scoped and uncertain. They never establish
an exact dish, ingredient, menu item, price, dietary property, availability,
promotion, restaurant identity, ownership, rights, or restaurant approval.

### Append-only versions and semantic states

Association history is append-only. A committed instruction is never edited,
overwritten, reassigned, broadened by upsert, or moved to another lineage. A
supported change creates one new immutable version naming the exact predecessor,
actor authority, reason, truth snapshot, policy version, canonical hash, and
server-authoritative UTC effective time.

The semantic states are:

- 'active_unassociated' — no target-specific business claim is authorized;
- 'active_candidate' — one restaurant-supplied target is bound for later
  evidence-aware reconciliation;
- 'needs_clarification' — the target or instruction is ambiguous, stale, or
  insufficient for target-specific work;
- 'withdrawn' — the restaurant withdrew the association without deleting the
  intake or original;
- 'invalidated' — a truth, rights, tenant, or integrity change made the bound
  association ineligible; and
- 'conflicted' — contradictory, branching, foreign, or mismatched evidence
  blocks association use pending an authorized resolution.

Only an authorized Client actor for the exact restaurant may supply, replace,
narrow, or withdraw a restaurant association through the supported path. Team,
workers, and AI may record observations, propose candidates, or raise an
exception, but they cannot impersonate the restaurant, manufacture business
truth, silently bind a target, or reactivate a withdrawn or invalid instruction.
A later Team decision about an exact Ready package does not rewrite the
restaurant's association history.

Withdrawal, invalidation, conflict, stale truth, Team rejection, duplicate
classification, or cleanup does not delete bytes. The original, instruction
history, rights history, receipt, and audit lineage remain private and
tenant-scoped until separate retention, legal-hold, recovery, and disposition
authority applies.

### Replay, concurrency, and lost acknowledgment

An exact authorized replay of the same association-registration key and
canonical envelope returns the same instruction identity, version, state, and
hash with no new row or side effect. Concurrent first-use calls have one
database winner; every loser returns that winner only after the tenant,
restaurant, intake, original generation, actor authority, rights version, mode,
target, truth snapshot, policy version, and canonical hash all match.

The same key with any different binding is a durable conflict. It fails closed
without selecting the earlier, later, more specific, or more permissive request.
A timeout or lost response is reconciled through an exact same-binding read and
replay; it never creates a second association, replacement intake, duplicate
receipt, or additional outbox work.

A later version transition uses one tenant-scoped semantic idempotency binding
to the exact predecessor, normalized replacement envelope, actor authority,
truth snapshot, reason, and policy version. Duplicate transitions converge.
Stale predecessors and branching histories fail closed, and no last-writer-wins
or mutable upsert behavior is allowed.

### Downstream invalidation and race safety

Every stage that would use a target-specific association rechecks the current
instruction before claim, before any chargeable or irreversible work, and before
committing output. An association or truth change racing with in-flight work is
resolved transactionally:

- uncommitted target-specific work stops;
- a committed private artifact remains in immutable lineage but becomes
  ineligible for further target-specific use when its bound instruction is
  stale or invalid;
- any caption, SEO field, alt text, package, or Ready version containing a claim
  bound to a stale association is append-invalidated;
- a concurrent package or Team decision succeeds only if the same current
  association, truth snapshot, and rights versions remain eligible at commit;
  and
- no worker retries, publishes, schedules, messages, or creates provider work to
  compensate for invalidation.

Association eligibility is necessary for target-specific internal work but is
never sufficient authority for Ready, Team approval, publication, scheduling,
messaging, review replies, advertising, website writes, provider uploads,
deletion, or any other external action.

### Authorization, isolation, privacy, and audit

Before any existence-sensitive target lookup and again inside the Task 23
transaction, trusted server code proves current non-null Client membership,
session-bound actor authority, and exact tenant and restaurant ownership.
Mutable claims, stale JWT metadata, an email address, Team access, an opaque
target or receipt handle, or visibility of a public menu label is insufficient.
Foreign, absent, and unauthorized targets produce the same Client-safe result.

Future implementation denies direct protected-table mutation to 'anon' and
'authenticated'. Any security-definer function uses a least-privilege owner,
safe explicit search path, schema-qualified objects, revoked public execution,
exact grants, deterministic locking, and database uniqueness. RLS remains
defense in depth for Client-safe reads, and the privileged function independently
checks tenant and actor authority even if its owner can bypass RLS. Neither a
service credential nor the registration function is exposed to the browser.

Client-safe receipts expose only the association state, supported target class
when safe, instruction version, and opaque reconciliation handle needed for that
restaurant's intake. They exclude private object coordinates, Storage or
provider tokens, signed URLs, internal actor identifiers, protected notes,
cross-tenant existence, raw evidence, account data, credentials, and media
bytes.

Sanitized audit events record opaque association and correlation identities,
semantic mode and transition, authority class, schema and policy versions,
truth-snapshot and canonical hashes, replay or conflict class, bounded timing,
and server timestamps. Routine logs and public tracker evidence never contain
private target data, free-form restaurant context, object paths, signed URLs,
raw request bodies, account data, credentials, or media bytes.

### Acceptance and task boundary

Task 25 is satisfied only when the source contract fixes all three invariants:

1. every accepted intake atomically receives one immutable tenant-scoped,
   versioned restaurant-association instruction bound to the exact intake,
   original generation, actor authority, rights version, explicit mode, target
   envelope when present, verified-truth snapshot, policy version, and canonical
   hash;
2. 'unassociated' remains a valid neutral state, while pixels, filenames,
   duplicate bytes, prior uploads, Team assumptions, AI observations, and
   mutable labels can never establish restaurant truth or silently bind a
   target; stale, withdrawn, invalid, ambiguous, or conflicting associations
   fail closed and invalidate target-specific downstream use without deleting
   bytes or rewriting history; and
3. replay, concurrency, timeout, version transition, authorization, RLS,
   privacy, audit, and downstream rechecks converge on one append-only history,
   while neither an association nor any derived candidate grants Ready, Team
   approval, publication, provider, deletion, or other external-action
   authority.

Task 26 defines the separate immutable ingestion receipt. Tasks 27–28 define the
initial outbox and audit correlation. Tasks 29–33 define duplicate policy,
retry, cleanup, recovery, authorization, and isolation. Task 61 defines later
SEO and copy metadata; Task 63 defines association reconciliation. Those later
tasks must preserve neutral abstention, restaurant-truth authority, exact
version binding, and append-only invalidation.

Task 25 changes only this source contract. It applies no migration, creates no
database row, function, grant, policy, Storage object, restaurant-truth change,
provider operation, production read or write, Momo recovery, deletion, merge,
deployment, publication, or schedule. No association instruction, candidate,
tracker state, or Ready package grants any such authority.

## ERR-T026-DIGEST-BOUNDARY-001 — receipt-time digest boundary

This append-only controlled successor resolves the isolated contradiction between
the locked Tasks 20-23 acknowledgment boundary and the original Task 26 receipt
wording. It is normative for Task 26 and every later schema, RPC, route, worker,
recovery, verification, duplicate, and audit task. Where the original Task 26
text requires a server-computed full-byte SHA-256 inside the atomic registration
transaction, this erratum supersedes that requirement.

### Receipt-time integrity state

The atomic accepted receipt binds the exact Task 21 immutable logical object
generation and the exact Task 22 authoritative Storage-complete point
observation, including observed byte length, MIME class, provider or catalog
identity, generation or version evidence, required opaque comparison tokens,
and server observation time. It also binds the explicit integrity state
`pending_async_verification`.

The registration transaction must not download the object, stream its full
bytes, compute a full-byte digest, trust a browser or client digest, reinterpret
an entity tag or provider checksum as a digest, or wait for byte inspection.
Therefore `pending_async_verification` is the only valid integrity state at
receipt commit. This preserves Task 20's bounded durable acknowledgment without
weakening the exact immutable-object binding required by Tasks 21 and 22.

### Append-only verification evidence

The first browser-independent verification stage claims the exact accepted
receipt and pinned logical object generation, rechecks current tenant, rights,
association, quarantine, policy, and object-binding eligibility, then
downloads or streams that exact private generation and computes SHA-256 over
all bytes. A successful result appends one immutable digest-evidence record
binding the receipt, intake, original, Task 22 observation, generation, byte
length, algorithm and implementation versions, computed digest, server time,
and stage correlation. It never edits or regenerates the ingestion receipt.

A changed or missing generation, length mismatch, read ambiguity, digest
mismatch, decode or integrity failure, or unsupported object becomes a fenced
processing exception or Needs Attention outcome with append-only evidence. It
does not fabricate a digest, accept replacement bytes, revoke the historical
durable-intake receipt, delete the original, return the Client to Saving your
upload, grant Ready, or authorize an external action. Exact-byte duplicate
classification and every downstream operation that needs canonical byte
identity wait for the appended digest evidence.

### Materially dependent contract revalidation

This erratum revalidates the locked dependent contracts without changing their
task outcomes, task order, or applied migration sources:

- **T026** keeps one immutable accepted receipt, with authoritative full-byte
  digest evidence explicitly pending instead of falsely present at commit.
- **T027** keeps the atomic initial outbox handoff; its first verification work
  claims the pinned generation and appends digest evidence.
- **T028** keeps one correlation root and append-only audit lineage; receipt
  acceptance and later digest verification are separate event kinds.
- **T029** keeps tenant-isolated exact-byte duplicate policy, but exact-byte
  comparison waits for authoritative appended digest evidence.
- **T030** keeps stable retry identities: receipt replay never creates another
  digest stage, and verification replay converges on one evidence record.
- **T031** keeps conservative cleanup: a pending digest is not absence,
  corruption, or deletion authority.
- **T032** keeps server-owned recovery: the pinned generation is reclaimed for
  verification without asking the restaurant to repeat an accepted upload.
- **T033** keeps default-deny authorization and isolation at both the accepted
  receipt transaction and the later private-byte verification stage.
- **T034** remains a valid forward-only base schema because its receipt stores a
  canonical receipt hash, not a claimed original-byte digest. T036 may add only
  forward schema hardening for the explicit pending state and later evidence.
- **T035** remains a valid upload-state model because `accepted` records the
  durable boundary and does not claim asynchronous integrity work passed.

The canonical and generated T034 and T035 migration pairs remain byte-identical
and unchanged. This revalidation neither rewrites applied migration history nor
turns T036 into PASS.

### Replay, schema, and proof consequence

Registration replay and concurrency compare the immutable object binding, Task
22 observation identity, version and tokens, observed length, and
`pending_async_verification` state; they do not compare a receipt-time byte
digest. Task 34 schema and Task 36 registration RPC must represent this pending
state and make any non-pending receipt-time state fail closed. The verification
schema and worker append digest evidence under their own semantic idempotency
key and fenced lease.

The verification matrix must prove that acknowledgment performs no full-object
egress or hashing, a lost acknowledgment replays the same receipt, the first
verification stage hashes only the pinned generation, digest replay converges,
and mismatch or replacement cannot rewrite receipt history or advance work that
requires verified bytes.

This erratum changes only the source contract. It performs no database,
Supabase, Storage, production, Momo, customer-data, provider, deletion, merge,
deployment, publication, scheduling, credential, external-account, or spending
action.

## Task 26 locked ingestion receipt contract

This section fixes the immutable ingestion receipt created by the Task 23 atomic
registration transaction. It is a source design contract, not a claim that the
current route, database, RPC, Client projection, or production system already
implements it. The receipt proves only that one exact authorized upload reached
durable intake with its original, rights, association instruction, and initial
processing handoff committed atomically. It never proves that media inspection,
decode, assessment, enhancement, content preparation, Ready validation, Team
approval, or any external action completed.

### Receipt identity and atomic commit boundary

Every accepted intake creates exactly one server-issued ingestion-receipt
identity distinct from the upload intent, session, upload occurrence, Storage
observation, immutable original, canonical media identity, rights instruction,
restaurant-association instruction, processing job, stage attempt, content
package, Ready proof, Team decision, and external action. The receipt is
committed in the same Task 23 transaction as the accepted session, intake,
immutable original lineage, exact Task 24 rights version, exact Task 25
association version, one initial Task 27 processing handoff, and the Task 28
correlation root.

The immutable receipt key and canonical payload bind:

- the exact tenant and restaurant;
- the authenticated submitting actor and authority class current at commit;
- the upload intent, server-owned session, upload occurrence, and registration
  idempotency identity;
- the Task 21 object binding and logical generation;
- the Task 22 authoritative Storage-complete observation identity, observed
  version, byte length, MIME class, opaque comparison tokens, and receipt-time
  integrity state `pending_async_verification`; authoritative full-byte
  SHA-256 evidence is appended by the first browser-independent verification
  stage under ERR-T026-DIGEST-BOUNDARY-001;
- the durable intake, immutable original, and canonical media identities;
- the exact Task 24 rights-instruction identity, version, state, policy version,
  and canonical hash current at commit;
- the exact Task 25 restaurant-association identity, version, state, truth
  snapshot reference when applicable, policy version, and canonical hash;
- the initial Task 27 processing-handoff identity and work class, without
  claiming that work ran;
- the Task 28 root correlation identity;
- the registration schema and policy versions;
- the server-authoritative accepted-at UTC timestamp; and
- one canonical receipt hash over the normalized immutable envelope.

No receipt may commit if any required bound identity is absent, foreign,
unauthorized, stale, internally contradictory, or mismatched to the same tenant,
restaurant, session, object generation, original bytes, actor authority, rights
version, association version, schema, policy, or canonical hash. The transaction
has one database winner and no partially accepted state: receipt, intake,
original lineage, instructions, initial processing handoff, and audit root
commit together or none of them commit.

Receipt identity never comes from a browser flag, local timestamp, filename,
extension, form label, object key, bucket path, signed URL, client-computed hash,
mutable restaurant field, pixels, duplicate similarity, response status alone,
or possession of an opaque identifier.

### Meaning of accepted durable intake

A successful receipt has one immutable semantic outcome: `accepted`. It means:

1. the server independently confirmed the exact stored object generation
   described by the Task 22 observation; authoritative full-byte digest
   evidence remains `pending_async_verification` until the append-only stage
   defined by ERR-T026-DIGEST-BOUNDARY-001;
2. authorization, tenant, restaurant, quota, idempotency, rights, association,
   and integrity checks passed at the registration commit;
3. the original and all required intake lineage are durably recoverable;
4. exactly one initial processing handoff exists for later browser-independent
   work; and
5. the same receipt can be reconciled after timeout, disconnect, browser close,
   or lost acknowledgment.

`accepted` is the only outcome that may produce Upload Complete. A request
that is rejected, conflicted, expired, unauthorized, still transferring,
Storage-uncertain, integrity-uncertain, or transaction-uncertain has no
successful ingestion receipt. Its safe error or protected failure evidence
cannot be relabeled as acceptance. If commit outcome is temporarily unknown,
the caller enters reconciliation instead of creating a replacement upload,
receipt, intake, media identity, or processing handoff.

Receipt acceptance does not mean valid image decode, acceptable media quality,
restaurant relevance, exact dish identification, current-offering truth,
successful AI work, successful enhancement, completed destination variants,
content or SEO correctness, Ready, approved, scheduled, published, or delivered.
It carries `externalWriteAllowed=false` and grants no privilege to Team, a
worker, AI, a provider, or the submitting Client.

### Replay, concurrency, timeout, and lost acknowledgment

An exact authorized replay of the same registration key and normalized binding
returns the same receipt identity, accepted-at time, canonical hash, intake,
original, instruction versions, processing-handoff identity, and correlation
root. It creates no additional row, audit root, processing job, charge,
provider call, package, or external action.

Concurrent first-use requests serialize on the exact tenant-scoped registration
identity. One transaction wins. Every loser returns that winner only after
rechecking that tenant, restaurant, session, object binding and generation,
Storage observation identity, version and opaque tokens, receipt-time
integrity state and observed length, actor authority, rights envelope,
association envelope, schema, policy, and canonical request hash are identical.
Any changed or foreign binding is a durable conflict and fails closed without
revealing which protected field differed.

A timeout, network loss, browser abort, function retry, or lost response is
reconciled by one tenant-scoped receipt lookup and exact replay. The result is
one of: the exact accepted receipt; a safe known non-acceptance; or a bounded
unknown/retry-later result while the authoritative transaction is still
unresolved. Absence is never inferred from a client timeout alone. Reconciliation
must not overwrite a session, reuse a key with changed content, or start
downstream work outside the atomic handoff.

### Immutable history and later invalidation

A committed receipt is append-only evidence and is never edited, deleted,
reassigned, broadened, regenerated, or made to describe later processing state.
Rights revocation, association withdrawal, truth changes, retention holds,
duplicate consolidation, processing failure, Team rejection, or later discard
do not change what was durably accepted. They create their own versioned events
and may invalidate governed downstream eligibility while preserving the receipt
and original lineage.

Every downstream stage resolves the receipt and rechecks current rights,
association, policy, retention, tenant, and integrity eligibility before using
the original or committing output. A stale or invalid current instruction blocks
the governed use but cannot erase the receipt, delete bytes, or make a different
tenant's receipt applicable. Identical bytes may share permitted pixel-only
observations under a later duplicate contract, but each authorized intake keeps
its own receipt, rights, association, tenant, actor, and decision lineage.

### Client-safe read model and privacy

The authenticated Client may reconcile only a receipt belonging to a current
authorized membership for the exact restaurant. The Client-safe projection
contains the minimum truthful intake facts needed for recovery:

- an opaque receipt handle;
- the semantic `accepted` outcome;
- the server accepted-at time;
- a safe media/intake handle;
- safe rights and association state summaries with their versions;
- a safe processing-handoff state of `queued` or equivalent, without internal
  lease or worker detail; and
- a stable correlation handle suitable for support without exposing internal
  identifiers.

It excludes object and bucket coordinates, signed URLs, provider identifiers,
raw request or response payloads, full byte hashes unless separately safe,
internal actor IDs, rights evidence, protected restriction text, truth-snapshot
contents, service credentials, worker leases, policy internals, another
tenant's existence, raw logs, account data, and media bytes. Foreign, absent,
expired-session, and unauthorized lookups remain indistinguishable in
Client-safe results.

Team and service projections remain least-privilege and purpose-bound. A Team
view may receive sanitized diagnostic lineage but cannot mutate, impersonate,
rebind, or manufacture a receipt. Service access is not exposed to the browser.
Future security-definer functions use a least-privilege owner, explicit safe
`search_path`, schema-qualified objects, revoked default `public` execution,
exact grants, deterministic locking, database uniqueness, and independent
tenant and actor checks even when the function owner can bypass RLS. RLS remains
defense in depth for every receipt projection.

### Correlation, audit, and observability boundary

The receipt is the durable boundary between synchronous intake and asynchronous
processing. Sanitized audit records bind the opaque receipt and correlation
identities, semantic acceptance or reconciliation class, authority class,
schema and policy versions, canonical hashes, replay/conflict classification,
bounded phase timings, and server timestamps. They do not copy private paths,
customer content, raw evidence, credentials, tokens, signed URLs, account data,
or media bytes.

Metrics distinguish Storage observation, registration transaction, receipt
commit, acknowledgment delivery, reconciliation, and first processing claim.
They must not treat downstream verification or Ready latency as synchronous
receipt latency. Alerts detect duplicate winners, orphaned receipts, missing
initial handoffs, handoffs without receipts, cross-tenant lookup attempts,
canonical mismatches, and reconciliation budgets exceeded. Task 28 defines the
complete event taxonomy; this task fixes only the receipt and correlation
boundary needed to make that later audit complete.

### Acceptance and task boundary

Task 26 is satisfied only when the source contract fixes all three invariants:

1. every accepted intake atomically receives one immutable, tenant-scoped
   ingestion receipt bound to the exact session, object generation, Storage
   observation, observed length, and receipt-time integrity state
   `pending_async_verification`, plus the intake/original identity, current
   rights and association versions, initial processing handoff, correlation
   root, actor
   authority, schema/policy versions, accepted-at time, and canonical hash;
2. exact replay, concurrency, timeout, browser abort, and lost acknowledgment
   converge on the same receipt without duplicate intake, media, instruction,
   processing, charge, provider, package, or external side effects, while
   mismatch, uncertainty, absence, and unauthorized access fail closed; and
3. Upload Complete means only durable `accepted` intake, the Client-safe read
   model reveals no protected or cross-tenant detail, later invalidation
   preserves immutable history, and no receipt implies decode, assessment,
   Ready, Team approval, publication, scheduling, provider, deletion, or other
   external-action authority.

Task 27 defines the separate processing outbox job. Task 28 defines the complete
correlation and audit-event taxonomy. Tasks 29-33 define duplicate, retry,
cleanup, recovery, authorization, and isolation rules. Tasks 34 and 36-38 author
and prove the schema, registration RPC, outbox/recovery RPCs, grants, RLS, and
Storage policies. Tasks 40-47 implement and verify the API, route, client
reconciliation, read model, timings, tests, security, and performance gates.

Task 26 changes only this source contract. It applies no migration, creates no
database row, function, grant, policy, Storage object, processing job, provider
operation, production read or write, Momo recovery, deletion, merge, deployment,
publication, schedule, credential change, or spend. No receipt, tracker state,
Client display, or Ready package grants any such authority.


## Task 27 locked processing outbox job contract

This section fixes the durable browser-independent processing handoff created
inside the Task 23 registration transaction and referenced by the Task 26
ingestion receipt. It is a source design contract, not a claim that the current
schema, RPCs, workers, Client projection, or production system already implement
it. The outbox job authorizes only bounded private processing orchestration. It
does not authorize a provider call, publication, scheduling, messaging, website
write, advertising action, deletion, Ready decision, Team decision, or any other
external action.

### Job identity and atomic creation

Every accepted intake creates exactly one initial processing-job identity,
distinct from the ingestion receipt, intake, media asset, stage execution,
worker attempt, lease, artifact, content package, Ready version, Team decision,
and external action. The Task 23 transaction inserts that job atomically with
the accepted intake, immutable original, current rights and association
instructions, ingestion receipt, and Task 28 correlation root. The transaction
commits all of them or none of them.

The immutable processing-job envelope binds:

- the exact tenant and restaurant;
- the Task 26 ingestion receipt, durable intake, media lineage, immutable
  original identity and logical object generation;
- the exact Task 24 rights-instruction identity and version and the exact Task
  25 restaurant-association identity and version current at registration;
- the processing workflow graph identity and version, root work class, stage
  contract version, normalized input identity, and canonical work hash;
- the registration schema and policy versions;
- the Task 28 root correlation identity;
- the server-authoritative creation time, initial availability time, and
  priority class from a bounded allowlist; and
- the Task 9 tenant-scoped processing-job idempotency identity.

A browser flag, filename, object path, upload response, mutable restaurant
label, pixel observation, AI guess, Team note, provider identifier, worker
attempt, local clock, random retry token, or possession of an opaque handle can
never define or authorize a job.

Exact authorized replay of the same tenant, intake, receipt, workflow graph,
normalized input, instruction versions, policy versions, and canonical hash
returns the same job. A changed tenant, lineage, object generation, workflow
version, input, rights version, association version, policy version, or hash is
a durable conflict. Concurrent first use has one database winner. No replay,
timeout, lost acknowledgment, worker restart, or lease expiry may create a
second initial job, duplicate stage execution, duplicate charge, or duplicate
external side effect.

### Server-owned state and append-only attempts

The authoritative job state is server-owned and tenant-scoped:

- 'queued' means durable work exists and is eligible for a future claim at or
  after its server-owned availability time;
- 'claimed' means one current fenced lease owns a bounded attempt; it does not
  mean the work succeeded;
- 'retry_wait' means a classified retriable failure committed an append-only
  attempt result and a server-computed next-available time;
- 'succeeded' means the exact workflow handoff reached its contract-defined
  private terminal result and committed the output references and attempt result
  atomically;
- 'needs_attention' means the bounded ordinary retry policy ended or a
  non-retriable integrity, authorization, safety, or ambiguity class requires a
  sanitized Team exception; and
- 'superseded' means a later authorized workflow version replaced unclaimed or
  invalidated work while preserving the complete old lineage.

States never come from browser memory, a process-local queue, log text, elapsed
client time, or a provider response alone. 'succeeded' is not Ready, approved,
published, scheduled, delivered, deleted, or externally acted. Terminal records
are never rewritten to look like a different attempt or workflow version.

Each claim creates one immutable attempt record with an attempt ordinal,
fencing generation, worker class, server claim and expiry times, normalized
input and contract hashes, outcome class, bounded safe timings, and sanitized
error taxonomy. Mutable convenience fields may cache the current state only
when they are transactionally derived from that append-only history and cannot
change its meaning.

### Claim, lease, fencing, and crash recovery

A worker claims work only through one atomic database operation that:

1. proves the job is 'queued' or eligible 'retry_wait', available by the
   database server clock, and not covered by an unexpired lease;
2. rechecks tenant, restaurant, receipt, intake, original generation, workflow,
   policy, current rights, current association, retention, and integrity
   eligibility;
3. advances a monotonically increasing fencing generation;
4. creates one attempt and one opaque lease token bound to that generation; and
5. commits 'claimed' with a bounded server-owned expiry.

Selection uses deterministic ordering and row-safe locking so concurrent workers
cannot both own the same generation and unrelated tenants are not blocked by one
claim. No network, model, transform, Storage download, or provider operation
runs while a database transaction or row lock remains open.

A heartbeat may extend only the exact current lease through a fenced
compare-and-set and only within an overall attempt deadline. It cannot revive an
expired, superseded, invalidated, or differently owned generation. Every output,
retry, or terminal commit presents the opaque token and fencing generation and
rechecks the same current bindings. A stale worker may finish local computation
but cannot commit output, charge ownership, schedule more work, or change state.

Lease expiry does not imply failure or authorize duplicate work. A bounded
reconciler first proves that the prior generation has no committed terminal
result or ambiguous non-idempotent action. It then append-closes the expired
attempt and returns the same job to 'queued', 'retry_wait', or
'needs_attention' under policy. Crash between output creation and job commit is
resolved through stage-level semantic idempotency and exact output readback;
the job never guesses absence and never deletes possible evidence.

### Retry, ambiguity, and failure policy

Failures are classified before retry:

- transient infrastructure, bounded dependency unavailability, and explicitly
  idempotent private stage failures may enter 'retry_wait';
- invalid media, corrupt or mismatched bytes, stale or revoked rights, withdrawn
  or conflicting association, cross-tenant evidence, policy mismatch,
  unsupported workflow input, safety failure, and integrity failure are
  non-retriable until a new authorized version or explicit recovery contract
  exists;
- timeout or transport loss around any possibly chargeable or non-idempotent
  operation is 'ambiguous', never automatic permission to repeat it; and
- provider, publication, scheduling, messaging, website, advertising, deletion,
  or other external-action work is outside this job and cannot be smuggled into
  a retriable work class.

Retry policy is versioned and records a finite attempt limit, finite elapsed-time
budget, capped exponential backoff, deterministic jitter seed, per-stage
timeout, overall deadline, and sanitized reason class. The database server
computes the next-available time. Exhaustion moves once to 'needs_attention'
without altering the receipt, original, rights history, association history, or
prior attempts. Team may review the exception but cannot manufacture success,
rewrite evidence, broaden rights, bind a restaurant from pixels, or authorize
an external action through job state.

### Authorization, tenant isolation, and current-instruction rechecks

Every claim, read, heartbeat, completion, retry, supersession, and reconciliation
is scoped by tenant and restaurant before any existence-sensitive lookup.
Workers receive only a least-privileged internal capability for the exact job,
attempt, work class, and deadline. A service credential, queue visibility,
receipt handle, worker identity, Team role, or access to a public restaurant
label is insufficient authority.

Current rights, association, retention, integrity, workflow, and policy
eligibility is re-read before claim, before any chargeable private work, before
each artifact commit, and before terminal success. A racing revocation,
withdrawal, truth change, hold, workflow supersession, or integrity failure
makes the stale generation unable to commit. Already committed private evidence
remains in immutable lineage but is append-invalidated for governed downstream
use. No invalidation deletes bytes, moves ownership across tenants, reuses an
identity, or triggers compensating provider or external work.

Future implementation denies direct protected-table mutation to 'anon' and
'authenticated'. Security-definer functions use a least-privilege owner,
schema-qualified objects, an explicit safe search path, revoked default public
execution, exact grants, deterministic locking, database uniqueness, and
independent tenant and actor checks even if the owner can bypass RLS. RLS
remains defense in depth. No worker service capability is exposed to the
browser.

### Client, Team, audit, and observability boundary

The Client-safe projection exposes only a stable post-intake state such as
'queued', 'processing', or 'needs_attention', plus safe bounded timing or
reconciliation guidance. It excludes object paths, signed URLs, byte hashes,
worker identities, lease tokens, fencing values, raw errors, internal attempt
counts when unsafe, protected rights or association evidence, provider data,
credentials, account data, raw logs, media bytes, and another tenant's
existence.

Team receives a sanitized exception view only when policy requires review. Team
cannot claim worker leases, alter immutable attempts, force 'succeeded', bypass
current instructions, or convert processing state into Ready or external-action
authority.

Task 28 audit events bind opaque job, attempt, receipt, and correlation
identities; state transition and failure class; workflow and policy versions;
fencing generation; bounded timings; replay or conflict class; and server
timestamps. Metrics cover queue depth and age, claim latency, lease expiry,
retry and ambiguity rates, terminal outcomes, stale commit rejection,
cross-tenant denials, and missing-job or duplicate-job invariants. Logs and
public tracker evidence never contain private object coordinates, customer
content, raw payloads, signed URLs, tokens, credentials, account data, or media
bytes.

### Acceptance and task boundary

Task 27 is satisfied only when the source contract fixes all three invariants:

1. every accepted intake atomically creates exactly one immutable tenant-scoped
   processing outbox job bound to the exact receipt, intake, original
   generation, workflow graph and input, current rights and association
   versions, policy versions, correlation root, server times, and canonical
   idempotency hash;
2. replay, concurrency, claims, fencing, heartbeats, lease expiry, crash
   recovery, bounded retry, ambiguity, supersession, and terminal commit
   converge on one append-only job and attempt history without duplicate work,
   charges, artifacts, or side effects; and
3. every execution and commit rechecks current tenant, authorization, rights,
   association, retention, integrity, workflow, and policy eligibility, while
   Client and Team views remain least-privilege and no job, receipt, tracker
   state, or success result grants Ready, provider, publication, scheduling,
   deletion, or other external-action authority.

Task 28 defines the complete correlation and audit-event taxonomy. Tasks 29-33
define duplicate, registration-retry, cleanup, recovery, authorization, and
isolation rules. Tasks 34 and 36-38 author and prove the schema, atomic
registration, outbox and recovery RPCs, grants, RLS, and Storage policies. Tasks
48 onward define and implement concrete processing stages and their
restaurant-general assessment requirements without weakening this job boundary.

Task 27 changes only this source contract. It applies no migration, creates no
database row, function, grant, policy, Storage object, queue message, worker
lease, model or provider call, production read or write, Momo recovery, deletion,
merge, deployment, publication, schedule, credential change, or spend. No job,
attempt, tracker state, Client display, Team exception, artifact, or Ready
package grants any such authority.


## Task 28 locked correlation and audit-event contract

This section fixes the append-only correlation and audit evidence required to
explain one upload from server-issued intent through durable intake and
browser-independent processing. It is a source design contract, not a claim
that the current schema, RPCs, routes, workers, telemetry, Client or Team views,
or production system already implement it. Audit evidence records what occurred
and under which authority; it never creates authority, repairs a failed
operation, establishes restaurant truth, or authorizes an external action.

### Root identity, causal graph, and aggregate ordering

The Task 23 registration transaction creates exactly one immutable,
tenant-scoped root correlation identity for each accepted intake and binds it to
the Task 26 ingestion receipt and Task 27 initial processing job. The root is
distinct from every upload intent, session, object binding, receipt, job, stage,
attempt, trace, log line, metric label, rights instruction, association
instruction, artifact, package, Ready version, Team decision, and external
action.

Every durable event has one server-issued event identity and one canonical
envelope binding:

- the exact tenant and restaurant;
- the root correlation identity;
- the subject kind and immutable subject identity;
- the aggregate kind, aggregate identity, and monotonically increasing
  aggregate sequence;
- the event type and event schema version;
- a causation event identity when another durable event directly authorized the
  transition, and an optional parent event identity for nested work;
- the authenticated actor or internal worker authority class, never a mutable
  display name as authority;
- server-authoritative occurred-at and recorded-at UTC times;
- the exact before and after state or semantic outcome when the event records a
  transition;
- sanitized reason, replay, conflict, failure, or reconciliation classes;
- the applicable workflow, schema, policy, rights, association, retention, and
  integrity versions and canonical hashes;
- exact safe evidence references and digests required to verify the claim; and
- one tenant-scoped semantic event idempotency identity and canonical envelope
  hash.

A trace ID, request ID, log token, browser session, filename, object path, signed
URL, email address, worker attempt, provider identifier, pixel observation,
restaurant label, AI guess, or Team note can never replace the root, event
identity, aggregate sequence, or authority binding.

Ordering is strict within each aggregate and explicit through causal links
between aggregates. There is no claim of one global wall-clock order across
independent tenants or workers. Equal or skewed timestamps do not establish
causation. A causal edge may connect only records that are authorized for the
same tenant and root; cross-tenant, foreign-root, missing-parent, backward,
duplicate-sequence, or contradictory edges fail closed.

### Canonical event taxonomy

The durable taxonomy uses versioned machine identifiers rather than free-form
log messages. At minimum it distinguishes:

- upload intent created, upload session reserved, transfer observed, Storage
  completion observed, observation conflicted, and session reconciled;
- registration started, registration conflicted, registration outcome unknown,
  intake accepted, ingestion receipt committed, acknowledgment delivered, and
  acknowledgment reconciled;
- rights instruction created, superseded, revoked, expired, or invalidated;
- restaurant association created, left neutral, superseded, withdrawn,
  conflicted, or invalidated;
- processing job enqueued, claimed, heartbeat accepted, stale claim rejected,
  retry scheduled, lease expired, attempt closed, job superseded, job succeeded,
  or job moved to needs attention;
- stage execution started, stage output committed, stage failed, stage outcome
  ambiguous, and stale output rejected;
- artifact created, verified, quarantined, superseded, or append-invalidated;
- package prepared, Ready validation passed or failed, Ready invalidated, and
  Team review requested, approved, rejected, or rejected as stale; and
- a separately authorized external-action receipt requested, executed,
  reconciled, denied, or remained ambiguous.

Later tasks define the detailed fields and authorities for stages, packages,
Ready, Team review, providers, and production recovery. Their events extend this
taxonomy without changing the rule that an event records authority rather than
granting it. In particular, a processing, Ready, Team, or audit event cannot be
treated as permission to publish, schedule, message, reply, advertise, change a
website, call a provider, delete data, spend money, or mutate production.

Events never encode restaurant identity, menu association, exact dish,
ingredients, availability, price, or current offering from pixels, filenames,
duplicate bytes, upload context, or tenant assumptions. Those claims require
their own same-tenant verified-truth evidence and exact instruction version.
Neutral or unassociated media remains valid audit lineage.

### Atomicity and semantic idempotency

A state-changing transaction commits its authoritative state change and the
matching durable event together or commits neither. Intake acceptance and its
root event commit with the Task 26 receipt and Task 27 initial job. A job claim,
heartbeat, retry, terminal outcome, instruction change, invalidation, stage
output, artifact, package, Ready transition, or Team decision follows the same
rule at its own authoritative boundary.

The semantic event key binds tenant, root, subject, aggregate, transition kind,
expected prior sequence, operation idempotency identity, applicable versions,
and canonical payload hash. Exact replay returns the same event. A changed
binding under the same key is a conflict. Concurrent first use has one database
winner; losers re-read that winner only after exact binding comparison.

A timeout, transport loss, browser abort, worker crash, or lost acknowledgment
is reconciled by the authoritative state and exact event key. The caller never
invents a replacement event, skips a sequence, backfills success from a log, or
assumes absence from timeout alone. If state may have committed without a
confirmed response, the result remains bounded unknown until exact readback
proves the event or safe non-occurrence.

An operational exporter may project committed events into metrics, traces,
alerts, analytics, or an external observability sink through a separate durable
delivery outbox. Export failure or duplicate delivery never rolls back the
authoritative event and never changes product state. Export consumers dedupe by
event identity and envelope hash. A metric, dashboard, trace, alert, log line,
warehouse row, or search index is not source of truth and cannot be replayed as
a product command.

### Immutability, correction, retention, and invalidation

Durable events are append-only. They are never edited, reordered, reassigned to
another tenant or root, made to describe a different actor or outcome, or
deleted merely to simplify a timeline. A proven metadata defect creates one
versioned correction event that binds the original event identity and hash,
exact corrected field, prior and corrected values, authority, reason, and
previous correction-chain hash. A correction cannot turn failure into success,
change task or release evidence, broaden rights, establish restaurant truth,
authorize an external action, or hide the original record.

Rights revocation, association withdrawal, retention change, integrity failure,
artifact supersession, Team rejection, or later recovery appends a new event and
invalidates governed downstream eligibility without rewriting history. A later
grant or corrected input requires new work and new events; it never silently
reactivates a stale package, Ready version, Team decision, or provider receipt.

Retention and erasure policy may restrict access, cryptographically retire
protected payload material, or append a tombstone only under later exact
authority. The minimum sanitized security, integrity, and authority lineage
remains sufficient to prevent identity reuse and explain decisions without
retaining unnecessary customer content. This task grants no deletion,
redaction, production, or retention-policy mutation authority.

### Authorization, isolation, and privacy tiers

Every event write, read, join, correction, projection, or export proves tenant
and restaurant scope before any existence-sensitive lookup. The state-changing
operation supplies authority; an event endpoint cannot manufacture a transition
on its own. Event ingestion accepts only a narrow server-internal capability
bound to the exact operation class, root, subject, tenant, schema version, and
deadline. A service credential, worker role, Team access, correlation handle, or
ability to read a public restaurant label is insufficient by itself.

Future implementation denies direct protected-event mutation to 'anon' and
'authenticated'. Security-definer functions use least-privilege owners,
schema-qualified objects, explicit safe search paths, revoked default public
execution, exact grants, deterministic locking, database uniqueness, and
independent tenant and actor checks even when an owner can bypass RLS. RLS
remains defense in depth. No privileged audit-write or export capability is
exposed to the browser.

Projections are purpose-specific:

- Client receives only simple truthful progress and reconciliation outcomes with
  one safe opaque correlation handle;
- Team receives a sanitized exception and review timeline only for authorized
  restaurant work;
- workers receive the minimum exact causal context needed for the leased job or
  stage; and
- security and operations receive protected evidence under separately governed
  least privilege.

Client and ordinary Team views exclude object or bucket coordinates, signed
URLs, full byte hashes when unsafe, lease tokens, fencing values, provider
identifiers, raw request or response bodies, customer content, private rights or
truth evidence, internal actor identifiers, credentials, tokens, account data,
cross-tenant existence, raw logs, and media bytes. Foreign, absent, and
unauthorized roots remain indistinguishable in Client-safe responses.

### Required proofs and observability

Verification proves exact-once semantic event creation under replay and
concurrency; no state-without-event or event-without-state commit; aggregate
sequence conflict rejection; causal-parent and same-root enforcement;
rights/association/version race invalidation; stale job and artifact commit
rejection; timeout and crash reconciliation; exporter deduplication; projection
privacy; cross-tenant denial; and append-only correction integrity.

Operational metrics use bounded-cardinality safe dimensions for event volume,
commit latency, reconciliation age, duplicate replay, conflict classes, sequence
gaps, missing causal parents, export backlog and age, stale commit rejection,
cross-tenant denial, and privacy-control failures. Alerts never include private
payloads. Public tracker evidence uses only task, source, release, check, and
sanitized proof identities.

### Acceptance and task boundary

Task 28 is satisfied only when the source contract fixes all three invariants:

1. each accepted intake has one immutable tenant-scoped root correlation
   identity and each authoritative transition atomically appends one
   schema-versioned event with exact subject, aggregate sequence, causal links,
   authority, state or outcome, server times, applicable versions, safe evidence,
   semantic idempotency identity, and canonical hash;
2. replay, concurrency, timeout, crash, correction, invalidation, export, and
   reconciliation preserve one append-only causal history without gaps,
   duplicate semantic events, cross-tenant edges, state/event divergence, or
   telemetry becoming command authority; and
3. Client, Team, worker, operations, and export projections remain
   purpose-bound and privacy-safe, while no event, correlation handle, metric,
   trace, log, dashboard, tracker state, processing result, or Ready record
   grants restaurant-truth, provider, publication, scheduling, deletion, or
   other external-action authority.

Tasks 29-33 define duplicate, retry, cleanup, recovery, authorization, and
isolation policies. Tasks 34 and 36-38 author the durable tables, registration,
outbox and recovery RPCs, grants, RLS, and Storage policies. Later processing,
artifact, content, Ready, Team, provider, and production tasks extend the event
taxonomy only with their own exact evidence and authority.

Task 28 changes only this source contract. It applies no migration, creates no
database row, function, grant, policy, Storage object, queue message, event,
export, alert, worker lease, model or provider call, production read or write,
Momo recovery, deletion, correction, redaction, merge, deployment, publication,
schedule, credential change, or spend. No correlation or audit record grants
any such authority.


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


## Task 29 locked duplicate-byte policy

This section fixes how Veroxa recognizes and safely handles exact duplicate media
bytes after trusted Storage completion. It is a source design contract, not a
claim that the current schema, Storage layout, registration path, workers,
models, caches, or production system already implement byte deduplication.

A cryptographic digest is evidence about exact bytes. It is not a tenant,
restaurant, upload, intake, rights, association, menu, artifact, Ready, or
external-action identity. Equality of bytes never establishes equality of
authority, business truth, intended use, retention, or workflow outcome.

### Trusted byte-equivalence identity

Byte equivalence is established only from a server-trusted read of the immutable
Task 21 logical object generation after the Task 22 Storage-complete observation
has passed. The canonical byte fingerprint binds:

- the digest algorithm and version;
- the exact byte length;
- the canonical digest of the complete stored generation;
- the trusted verification implementation version;
- the original-integrity policy version; and
- the verified-at server time and Task 28 correlation event.

A client-supplied checksum, multipart provider token, filename, extension,
reported MIME type, object key, upload context, EXIF field, perceptual hash,
embedding, visual similarity score, or AI label cannot prove exact byte
equivalence. A partial read, timeout, changed generation, unavailable algorithm,
length mismatch, digest mismatch, or conflicting verifier result is bounded
unknown and fails closed. The system never treats probable or visually similar
media as an exact duplicate.

The canonical strong digest and length are compared together. Any credible
collision, algorithm deprecation, corrupt read, or contradictory observation
quarantines the comparison, preserves both logical originals, records a typed
audit event, and requires a versioned migration or Team exception. It never
coalesces identities or chooses a winner from timing.

### Four distinct duplicate cases

The policy distinguishes four cases that cannot be collapsed:

1. **Exact operation replay.** The same tenant, upload intent, registration key,
   stored generation, byte fingerprint, and canonical binding returns the
   existing Task 26 receipt and Task 27 job. It creates no second intake, job,
   attempt, charge, artifact, or event for the same semantic transition.
2. **Concurrent first use.** Competing first registrations for one exact
   operation have one database winner. Losers re-read and compare the complete
   winner binding before returning it; any mismatch is a conflict.
3. **New deliberate intake of identical bytes.** A separately authorized upload
   intent is a new intake even when its bytes equal a prior intake. It receives
   its own receipt, rights instruction, restaurant-association instruction,
   correlation root, audit events, retention and deletion decisions, and
   Client/Team history. The earlier intake is neither returned nor disclosed as
   the new operation's result.
4. **Foreign-tenant or foreign-restaurant equality.** Equality may never reveal
   that another tenant or restaurant possesses the bytes, may never return or
   join its identifiers, and may never copy its rights, association, verified
   truth, copy, artifacts, Ready state, Team decision, or external-action
   evidence. Authorized callers receive the same safe result shape and class
   regardless of a foreign match.

A same-tenant duplicate cohort is an internal, access-controlled optimization
relationship, not a replacement identity. It binds each member's exact logical
original, digest version, tenant and permitted scope and remains append-auditable.
Removing or invalidating one membership never rewrites another intake.

### Shareable and non-shareable work

Veroxa may reuse only a deterministic, pixel-only observation result when all of
the following match exactly:

- trusted byte fingerprint and byte length;
- decode, safety, assessment, model, prompt, schema, policy, and artifact
  contract versions;
- the declared pixel-only input boundary and canonical output hash;
- retention, rights, integrity, quarantine, and processing eligibility at read
  and commit; and
- an explicit cache-scope policy that permits the reuse.

The reusable result contains neutral observations about visible pixels, such as
`burger`, `french_fries`, `beverage`, `food_close_up`, or
`restaurant_interior`, with confidence, uncertainty, provenance, and model
versions. It cannot contain tenant identity, restaurant identity, filename,
upload context, exact menu item, ingredients, availability, price, current
offering, private notes, restaurant-specific copy, verified truth, association,
rights conclusions, Ready eligibility, Team decisions, or provider instructions.

Cross-tenant reuse, if later implemented, is an opaque server-side computation
cache only. Its key and lookup must be non-enumerable and inaccessible through
Client, Team, ordinary authenticated, tenant SQL, logs, metrics, or timing
behavior. Each authorized intake receives its own tenant-scoped projection,
lineage event, current-instruction checks, and downstream decisions. Cache hit or
miss never changes the user-visible semantic outcome and never proves another
tenant supplied the media.

All contextual work is non-shareable across intakes unless a later contract
independently proves an exact safe scope. This includes rights, association,
restaurant truth, SEO or copy, enhancement choices based on restaurant context,
destination packages, Ready proof, Team approval, retention and deletion,
provider operations, publication, scheduling, messaging, advertising, and every
external action.

### Cost and side-effect deduplication

A deterministic pixel-only stage may have one canonical computation identity
binding the fingerprint and every implementation and policy version. Exact replay
or concurrent claims converge on one result through the Task 27 fenced job and
later stage-lease contracts. A waiting intake references the committed reusable
observation only after validating the full cache binding and its own current
eligibility.

An in-progress, failed, ambiguous, quarantined, superseded, revoked, expired, or
version-mismatched computation is not a successful cache hit. The caller either
waits, safely reconciles, performs separately authorized bounded work, or moves
to Needs Attention under later retry policy. It never guesses success, skips a
charge reconciliation, or retries a possibly committed provider action under a
new key.

No byte match authorizes a model call, provider call, spend, transformation,
deletion, publication, scheduling, messaging, website write, advertising action,
or other side effect. Provider and spend deduplication additionally require the
Task 55 exact authority, operation key, and ambiguity protocol. This task creates
no provider authority.

### Storage, retention, revocation, and deletion boundary

Every accepted intake keeps a logical immutable-original identity and
independent access and retention lineage. This policy does not authorize
physical Storage coalescing, object moves, overwrites, reference-count deletion,
or garbage collection.

If a later separately authorized implementation stores one physical byte payload
behind multiple logical originals, it must atomically maintain tenant-blind
physical references outside tenant-visible surfaces, prove that each logical
identity retains its own immutable generation and access controls, honor every
hold and retention requirement, and delete physical bytes only when all
references and holds are independently ineligible. Failure or uncertainty
preserves bytes and records Needs Attention; it never deletes first and repairs
metadata later.

Rights revocation, association withdrawal, tenant deletion instruction, legal or
security hold, quarantine, or retention transition applies to the exact logical
lineage that carries it. It invalidates governed reuse and downstream eligibility
as required but does not silently change another intake's rights or truth. A
foreign lineage cannot keep a tenant-visible record alive, reveal itself through
status, or block a safe tenant operation without a privacy-preserving internal
decision.

### Authorization, privacy, and observability

Duplicate lookup and cohort mutation are privileged server operations with
tenant context derived from authenticated authority, not caller-supplied tenant
fields. RLS and security-definer boundaries deny direct digest search,
cross-tenant joins, cache enumeration, cohort reads, or foreign reference counts.
Service-role access remains narrow, named, auditable, and unavailable to Client
or Team sessions.

Client-safe projections never reveal digest values, byte-match flags, cache keys,
other intake counts, other restaurants, other tenants, physical storage
identity, or internal cost state. Team may see only the exact restaurant's
authorized duplicate relationship when operationally necessary, with safe
reason and lineage handles. Operational evidence uses bounded-cardinality
outcomes such as replay, deliberate_same_tenant, reusable_pixel_observation,
ineligible_reuse, collision_suspected, or foreign_match_hidden; it excludes
digests, media bytes, object paths, accounts, and private payloads.

Metrics cover trusted fingerprint latency and failure, semantic replay,
concurrent convergence, eligible observation-cache reuse, stale or unsafe reuse
rejection, prevented duplicate compute or charge, collision quarantine,
cross-tenant denial, retention-reference uncertainty, and privacy-control
failure. Alerts and tracker evidence remain sanitized.

### Required deterministic proofs

Verification includes:

- exact replay, concurrent first use, timeout, crash, and lost-ack convergence;
- same filename with different bytes, different filename with identical bytes,
  exact duplicates, and visually similar non-identical bytes;
- deliberate same-tenant and different-restaurant intakes with independent
  receipts, rights, association, truth, retention, and Ready decisions;
- identical bytes under two synthetic tenants with zero identifier, count,
  digest, cache, timing, rights, association, copy, or Ready disclosure;
- version-matched neutral pixel-observation reuse and rejection for changed
  decode, model, prompt, schema, policy, rights, retention, quarantine, or
  integrity inputs;
- clear burger, clear fries, burger-and-fries, ambiguous food, beverage, and
  restaurant-interior fixtures with unsupported tenant, menu, ingredient,
  availability, and price claims rejected;
- fenced concurrent computation, failed and ambiguous work, duplicate charge
  prevention, and stale-result rejection; and
- independent hold, revocation, invalidation, and deletion eligibility for each
  logical original, including safe failure under uncertain reference state.

### Acceptance and task boundary

Task 29 is satisfied only when the source contract fixes all three invariants:

1. trusted exact-byte equality is versioned evidence, while replay, concurrent
   first use, deliberate new intake, and foreign-tenant equality have distinct
   deterministic outcomes and never collapse logical identities;
2. only fully version-matched neutral pixel observations may be reused, with
   fenced exact-once computation and no cross-intake reuse of rights,
   association, restaurant truth, copy, artifacts, Ready, Team, retention, or
   external-action decisions; and
3. tenant isolation, privacy, collision handling, immutable-original lineage,
   hold and deletion safety, observability, and negative-inference fixtures
   prevent duplicate optimization from becoming disclosure, authority, data
   loss, duplicate spend, or unsupported restaurant truth.

Tasks 30–33 define registration retry, expiry cleanup, stored-without-registration
recovery, and durable-intake authorization and isolation. Later schema and
runtime tasks must materialize this policy without weakening it.

Task 29 changes only this source contract. It performs no database, Storage,
cache, model, provider, production, Momo, deletion, merge, deployment,
publication, scheduling, credential, external-account, or spending action.


## Task 30 locked registration retry-reconciliation contract

This section fixes how Veroxa resolves an interrupted, timed-out, or repeated
intake-registration request without asking the restaurant to upload completed
bytes again. It is a source design contract, not a claim that the current route,
RPC, schema, workers, Client, or production system already implements it.

Retry is reconciliation of one exact Task 9 operation. It is never permission to
invent a replacement upload intent, session, object binding, registration key,
intake, receipt, rights instruction, association instruction, correlation root,
job, or audit history.

### Immutable reconciliation binding

Every retry carries only an opaque status handle and the original
intake-registration idempotency key. Trusted server code re-derives the
authenticated actor, tenant, restaurant, membership and authority, then compares
the complete canonical binding already locked by Tasks 21–29:

- upload intent, upload session and reservation;
- immutable logical original identity and generation;
- authoritative Storage-complete observation and version;
- trusted byte length, digest, algorithm and integrity version when available;
- normalized registration request and canonical hash;
- initial rights and restaurant-association instruction identities, versions and
  hashes;
- registration, receipt, outbox, correlation, duplicate, schema and policy
  versions; and
- expected prior session state and operation-created server time.

Possession of the handle or key is not authorization. A retry cannot supply or
change tenant, restaurant, actor, object, generation, rights, association,
workflow, byte, truth, retention, or policy bindings. Exact equality returns or
continues the original operation; any changed binding is a durable conflict.

A Client-generated replacement key after timeout is a new unproven operation and
must not be used to recover the prior bytes. The Client preserves the same
opaque status handle across retry, refresh, navigation, suspension, browser
close, application restart, and lost acknowledgment.

### Authoritative resolution order

Each retry executes one deterministic server-owned resolution in this order:

1. authenticate and derive current tenant-scoped authority;
2. load the original session and immutable object binding by the opaque handle
   through a non-enumerable lookup;
3. read the atomic Task 23 registration outcome by the original operation key;
4. if an accepted receipt exists, compare its complete binding and return that
   exact Task 26 receipt as `accepted_replay`;
5. if a durable conflict exists, return the same sanitized `conflict` and
   perform no work;
6. if registration is provably absent and the exact Task 22 Storage-complete
   observation is valid, acquire or observe one fenced reconciliation claim for
   that operation;
7. if commit outcome may be present but cannot yet be proven, persist and return
   `reconciling` until exact readback proves commit or safe non-occurrence; and
8. only after safe non-occurrence is proven may the claim invoke the same atomic
   Task 23 transaction with the original canonical binding.

The transaction either commits intake, receipt, rights, association, initial
outbox job, correlation root and audit events together or commits none. A retry
never backfills only the missing-looking row, reconstructs success from logs,
copies another duplicate's receipt, or creates downstream work before the exact
registration outcome exists.

### Durable claim and attempt history

Reconciliation has one tenant-scoped operation identity and append-only attempt
history. Each attempt records safe server times, normalized reason class,
expected prior state, claim epoch, lease deadline, worker authority class,
outcome class and Task 28 event identity. Private coordinates, raw payloads,
signed URLs, byte digests, accounts and credentials are excluded from routine
evidence.

Claims use monotonically increasing fencing epochs. One live claim owns the
right to retry the atomic transaction. Concurrent Client requests, API retries,
workers and recovery scans either observe that owner or acquire a later epoch
only after server-time expiry and compare-and-set. A stale owner cannot commit,
renew, close, report success, or schedule retry after a newer epoch exists.

Heartbeat loss, worker crash, function timeout, database disconnect and
controller restart preserve the attempt and operation state. The next eligible
owner re-reads authoritative registration and Storage state before deciding
whether work remains. Lease expiry alone never proves that the transaction did
not commit.

### Result classes and Client behavior

The reconciliation projection exposes only:

- `accepted_replay` — the exact accepted receipt is proven and returned;
- `stored_pending_intake` — the exact original is proven stored and no
  registration commit is presently proven; Veroxa owns retry;
- `reconciling` — another fenced owner is active or commit outcome remains
  bounded unknown;
- `conflict` — an immutable binding, authority, integrity, or version mismatch
  prevents safe reconciliation;
- `needs_attention` — bounded automated recovery is exhausted or policy
  requires an authorized human decision; or
- an authorization-safe not-found response indistinguishable from a foreign
  tenant, invalid handle, or inaccessible operation.

Only `accepted_replay` is Upload Complete. The Client does not display
database, Storage, worker, lease, key, digest, retry-count, object, or provider
terminology. It may continue safe polling with the same handle and show a simple
Checking or Needs Attention state.

A response timeout never becomes failure or permission to upload again. The
Client first resumes the same handle. A new deliberate upload is allowed only
after the user explicitly chooses new work and receives a new upload-intent key;
it does not resolve, replace, cancel or delete the older operation.

### Retry eligibility and version transitions

Before every transaction attempt and terminal response, trusted code rechecks
current membership, tenant isolation, session eligibility, object integrity,
Storage observation, rights, association, retention, quarantine, schema,
workflow and rollout policy.

The retry request itself remains byte-exact to its original normalized binding.
A changed request cannot silently update that binding. If an instruction became
revoked, expired, superseded, conflicting or ineligible before initial commit,
the attempt fails closed or moves to Needs Attention under the applicable
policy. It never commits using stale authority merely to manufacture a receipt.

If registration already committed and a later rights, association, retention or
policy transition occurred, retry still returns the immutable accepted receipt
with the current safe state projection. The later transition governs downstream
eligibility through append-only invalidation; it does not rewrite or duplicate
the original registration.

Task 29 exact duplicate evidence cannot substitute for registration readback. A
same-tenant or foreign duplicate never supplies the receipt, rights,
association, correlation, Ready state or retry outcome for this operation.

### Bounded automated recovery

Retry budgets are server-owned, versioned and measured from the first uncertain
or stored-pending outcome. They define:

- maximum immediate transaction retries;
- backoff and jitter ranges;
- maximum claim duration and heartbeat interval;
- maximum automated reconciliation age;
- concurrency and per-tenant rate limits; and
- the exact conditions that terminally project Needs Attention.

Only typed transient failures consume an automated retry. Binding conflict,
authorization failure, invalid or changing generation, revoked rights,
quarantine, credible collision, unsupported schema or proven permanent failure
does not spin. Rate limiting preserves the operation and returns the same safe
status handle.

Backoff state is durable and monotonic. Browser refresh, duplicate requests,
worker restart or clock skew cannot reset the budget or make a retry earlier.
Server-authoritative UTC time controls eligibility. Exhaustion creates one
append-only Needs Attention transition with a safe reason and recovery owner; it
does not delete bytes or the operation.

### Interaction with expiry, cleanup and recovery

Task 31 may expire only a session proven empty. A stored, uncertain, actively
claimed, committed or conflicting registration cannot be treated as empty
because the browser disappeared or a timer elapsed. Retry and expiry race through
one compare-and-set boundary.

Task 32 owns stored-without-registration recovery. The Task 30 claim is the
per-operation mechanism it uses; the Task 32 scan may discover eligible work but
cannot create a second reconciliation identity or bypass this binding, fence,
budget or result model.

Cancellation is not a retry outcome once bytes exist or may exist. Cleanup,
retention and deletion remain separate authority. No retry, conflict, timeout,
lease expiry, Needs Attention state or duplicate match authorizes object
overwrite, relocation, reuse or deletion.

### Authorization, isolation and privacy

All reconciliation reads and writes are tenant scoped. RLS and narrowly named
security-definer functions derive tenant and actor from trusted context, validate
current membership, and expose no digest search, foreign identifier, object
coordinate, reference count, raw error, worker identity or internal key.

Client and Team enumeration, cross-tenant joins, changed-tenant handles and
timing or error-class oracles fail closed. Team may inspect only the exact
restaurant's safe retry timeline when authorized and operationally necessary.
Service-role workers receive the minimum claimed operation and never a general
tenant bypass through this contract.

Metrics use bounded-cardinality classes for accepted replay, stored pending,
active reconciliation, claim takeover, stale-owner rejection, conflict,
authorization denial, retry age, budget exhaustion and Needs Attention. Alerts
and tracker evidence contain no media bytes, paths, digests, signed URLs,
accounts, tokens, credentials or private incident identifiers.

### Required deterministic proofs

Verification covers:

- commit success with response loss, transaction rollback, timeout before commit,
  timeout after commit, and indeterminate transport outcome;
- browser abort, close, refresh, navigation, application restart and repeated
  polling using the same handle;
- exact replay, same-key mismatch, concurrent first use, concurrent Client and
  worker retries, stale claim, heartbeat loss, lease expiry and worker crash;
- stored object with valid observation, object absence, wrong generation,
  changing metadata, digest mismatch, collision quarantine and observation
  uncertainty;
- rights or association revocation, supersession, expiry and race before and
  after registration commit;
- duplicate bytes under the same and different tenants without receipt,
  authority, truth, count, digest, cache or timing disclosure;
- expiry and cleanup racing registration, accepted receipt preservation and
  zero unsafe deletion; and
- bounded backoff, rate limiting, exhaustion, one Needs Attention outcome and
  later authorized recovery without duplicate intake, job, charge, artifact or
  Ready transition.

### Acceptance and task boundary

Task 30 is satisfied only when the source contract fixes all three invariants:

1. every retry is an exact reconciliation of one original tenant-scoped
   registration binding and deterministically returns the existing accepted
   receipt, continues one fenced recovery operation, or fails closed;
2. timeout, lost acknowledgment, concurrency, worker crash, version transition,
   duplicate bytes, expiry and bounded retry converge without replacement
   upload, duplicate registration, partial backfill, stale authority or unsafe
   deletion; and
3. Client simplicity, tenant isolation, privacy, append-only evidence,
   observability, Needs Attention and external-action locks remain intact.

Tasks 31–33 define expiry cleanup, stored-without-registration discovery and the
full durable-intake authorization and isolation proof. Later schema, RPC, route,
Client and worker tasks must materialize this contract without weakening it.

Task 30 changes only this source contract. It performs no database, Storage,
production, Momo, model, provider, deletion, merge, deployment, publication,
scheduling, credential, external-account or spending action.

## Task 31 reservation-expiry cleanup contract

This section turns the Task 10 expiry state machine and the Task 30
reconciliation boundary into one deterministic cleanup contract. Its purpose is
to retire abandoned reservation capacity and secret-bearing transfer
capabilities without ever treating browser silence, elapsed time, an unavailable
Storage read, or a missing response as proof that no original exists.

### Root cause and protected invariant

The earlier design says only a proven-empty session may become expired_empty,
but it does not yet define one durable cleanup identity, the exact proof
snapshot, fenced ownership, terminal receipt, batch and retry behavior, or the
winner for every Storage, registration, and expiry race. Without that detail, a
timer-driven cleanup could revoke live work, race a final upload, duplicate
reconciliation, expose tenant existence, or make a possible original
unrecoverable.

Cleanup therefore protects this invariant:

> Expiry may retire an empty reservation, but it may never discard, overwrite,
> hide, or classify as empty an original that exists or might exist.

The cleanup mechanism owns reservation metadata only. It grants no byte
deletion, retention disposition, registration, Ready, provider, publication,
scheduling, or other external-action authority.

### Immutable cleanup identity

Every evaluation has one server-issued cleanup identity derived from the exact:

- tenant and upload-intent namespace;
- upload session and immutable object binding;
- reservation, session-state, and expiry-policy versions;
- expected private bucket, object identity, and generation constraints;
- authoritative expiry deadline and cleanup eligibility timestamp;
- current registration-reconciliation identity, when one exists;
- cleanup algorithm and evidence-schema versions; and
- canonical semantic idempotency hash.

The identity contains no restaurant name, account detail, object path, signed
URL, digest, token, credential, or media byte. It is never recycled for a new
upload. Repeated scans, manual safe retries, worker restarts, and concurrent
claimants reuse the same identity and append attempts beneath it.

A new policy version does not silently move an existing deadline. A narrowly
authorized extension creates an append-only version transition before the old
deadline wins and preserves both values and the reason. Client clock, browser
presence, signed-URL lifetime, queue delay, worker clock, and polling cadence
never change eligibility.

### Eligibility and authoritative evidence snapshot

Server-authoritative UTC uses now greater than or equal to expires_at as the
time predicate. Time eligibility is necessary but never sufficient. One
transaction acquires the cleanup claim and records the versions it expects.
The claimant then obtains a fresh, tenant-scoped evidence snapshot containing:

1. the current session state and its compare-and-set version;
2. the exact object binding and latest authoritative Storage observation;
3. any active server-confirmed transfer claim and its lease or completion
   evidence;
4. any immutable intake receipt or committed registration result;
5. any registration-reconciliation operation, fence, attempt, or terminal
   outcome;
6. any cancellation, quarantine, hold, retention, or disposition instruction;
   and
7. the current authorization, tenant membership, rights, association, and
   relevant policy versions.

Cached absence, a list result, browser telemetry, a HEAD timeout, an eventual
consistency gap, an object-not-found response without generation-safe proof, or
the absence of a database row alone is not an absence proof. Storage evidence
must be authoritative for the exact binding and stable across the prescribed
observation boundary. Conflicting, changing, stale, unreadable, or unavailable
evidence is uncertainty.

### Deterministic classification

The exact snapshot produces one of six outcomes:

- **not_due_or_live** — the deadline has not won, or a valid transfer claim is
  active. The session remains live and cleanup records only a safe deferral.
- **accepted_preserved** — an immutable intake receipt exists. The accepted
  session is returned unchanged and can never expire.
- **stored_pending_reconciliation** — exact bound bytes exist without an
  accepted receipt. The session becomes or remains stored_pending_intake and
  one Task 30 reconciliation identity is woken.
- **uncertain_reconciling** — Storage, transfer, registration, generation, or
  version evidence is uncertain or conflicting. The session becomes or remains
  reconciling; no empty result is allowed.
- **expired_empty** — the deadline won and one fresh race-safe snapshot proves
  no receipt, no stored or possibly stored bound original, no active transfer,
  and no live registration or reconciliation claim.
- **needs_attention** — the bounded evidence or claim budget is exhausted, a
  permanent conflict is proven, or cleanup cannot safely classify the session.

Only expired_empty is a cleanup success. Stored bytes are a recovery input, not
cleanup waste. Uncertainty is owned work, not absence. Needs Attention keeps the
session private and recoverable and identifies a safe internal recovery owner.

### Fenced single-owner execution

Cleanup uses a monotonically increasing claim fence with owner, claimed_at,
lease_expires_at, heartbeat_at, expected session version, expected evidence
version, and attempt number. Claim, deferral, classification, and terminal
commit use compare-and-set. A stale or superseded owner cannot commit even when
its earlier evidence once looked valid.

A worker may take over only after server time proves the previous lease expired
and no newer fence exists. Takeover re-reads all evidence; it never trusts the
prior attempt's absence decision. Crash before claim writes nothing. Crash
after claim is recoverable. Crash after terminal commit replays the same
terminal receipt. Heartbeat loss cannot extend ownership, and a late worker is
rejected before any state change.

Exactly one terminal cleanup receipt binds the cleanup identity, fence,
pre-state, decision, authoritative evidence versions, server time, policy
version, safe reason, resulting state, audit-event identity, and canonical
receipt hash. Duplicate success receipts, divergent terminal outcomes, or
in-place edits are forbidden.

### Atomic winner rules

The terminal compare-and-set is the race boundary:

- registration or receipt commit before cleanup wins returns
  accepted_preserved;
- a stable Storage-complete observation before cleanup wins returns
  stored_pending_reconciliation;
- a transfer claim that remains valid defers cleanup;
- a transfer completing while cleanup evaluates invalidates the snapshot and
  forces a fresh read;
- registration reconciliation with the current fence prevents an empty commit;
- an expiry-empty commit that wins first terminally closes only the old
  reservation identity; any later bytes at that retired binding are a conflict
  for Task 32 recovery and cannot be deleted or silently attached;
- concurrent cancellation and expiry converge on one empty terminal state and
  one receipt only when both share the same fresh absence proof; and
- retention, legal hold, quarantine, or disposition state can restrict cleanup
  but cannot turn uncertain bytes into empty evidence.

No transaction partially clears capability state and then fails to record its
receipt. The state transition, secret-reference retirement, audit event, and
terminal receipt commit atomically. External Storage mutation is not part of
that transaction and is not authorized by this task.

### What cleanup may retire

After expired_empty commits, cleanup may atomically:

- reject further use of the expired reservation and transfer capability;
- remove active access to server-held ephemeral capability references;
- close empty transfer claims and release bounded reservation capacity;
- retain the non-secret immutable identity, safe terminal receipt, and audit
  lineage; and
- project a simple expired result that tells the Client a deliberate new upload
  requires a new upload-intent key.

Cleanup does not erase the session identity or rewrite history. It does not
delete an original, derivative, receipt, rights record, association instruction,
outbox job, audit event, quarantine record, or recovery evidence. It does not
issue a replacement session automatically and does not reuse an object binding.

Secret material is never copied into the receipt. Revocation or removal of a
capability reference is idempotent and scoped to the exact expired-empty
reservation. A failed secret-reference retirement leaves the session closed,
records a sanitized internal retry, and cannot reopen transfer authority.

### Bounded scans, retries, and load

Scans select due candidates by indexed server-time and stable cursor, partition
by tenant-safe opaque ranges, and use skip-locked or equivalent claim behavior.
They process bounded batches with explicit maximum rows, transaction duration,
Storage observations, retry attempts, and concurrency. No full-table tenant
join, cross-tenant digest query, unbounded loop, or one-tenant starvation is
allowed.

Transient database, Storage-observation, or claim failures use durable
exponential backoff with jitter and a fixed total wall-clock budget. Rate
limiting and circuit breaking preserve the cleanup identity and do not reset
the deadline or attempt count. Proven conflict, authorization failure,
unsupported schema, changing generation, or exhaustion does not spin; it
creates one owned Needs Attention outcome.

The scan may discover work but cannot itself declare absence. Only the claimed
evaluation transaction and fresh evidence protocol can commit expired_empty.
Retrying the scan, worker, or operator action cannot multiply receipts, wake
duplicate registration, or create a new cleanup identity.

### Authorization, isolation, retention, and privacy

Every read, claim, and transition is tenant scoped. RLS and narrowly named
security-definer functions derive tenant and actor from trusted context,
validate current authorization, and accept no caller-selected foreign tenant,
path, digest, receipt, or object generation. Service workers receive only the
claimed opaque identity and minimum fields needed for evaluation.

Client projection exposes only a safe status handle, whether the reservation is
live, accepted, checking, expired empty, or needs help, and a safe next action.
It never exposes Storage coordinates, observations, claims, worker identity,
rights detail, retention or hold state, raw failure, or foreign existence. Team
projection is limited to authorized restaurant exceptions and a sanitized
timeline. Different tenants with identical bytes, deadlines, or outcomes reveal
nothing about each other.

Expiry is not retention eligibility. elapsed time, browser loss, cancellation,
duplicate classification, revoked rights, Team rejection, rollback, cost
pressure, or an empty reservation receipt never grants byte-deletion authority.
Any possible bytes remain private and recoverable under the Task 10 quarantine
and later separately authorized disposition contract.

### Audit and observability

Each attempt emits the Task 28 correlation and audit envelope with cleanup
identity, safe result class, session-version transition, claim fence, attempt,
duration bucket, evidence-age bucket, policy version, and causal event. Metrics
cover due lag, deferrals, accepted preservation, stored recovery wakes,
uncertain reconciliation, empty expiry, stale-owner rejection, retry,
exhaustion, and Needs Attention using bounded-cardinality labels.

Alerts distinguish scan delay from unsafe classification risk. Logs, metrics,
traces, tracker evidence, and user projections contain no tenant name, account,
object path, signed URL, digest, media bytes, token, credential, raw provider
response, or private incident identifier.

### Required deterministic proofs

Verification covers:

- deadline just before, exactly at, and just after expiry using server UTC;
- active transfer, transfer heartbeat loss, lease expiry, completion at the
  boundary, and a late completion after expired_empty;
- object absent with authoritative stable proof, object present, wrong
  generation, changing metadata, partial transfer, observation timeout, stale
  cache, and eventual-consistency simulation;
- receipt before claim, during evaluation, immediately before commit, and replay
  after cleanup;
- concurrent registration retry, Task 30 reconciliation, cancellation,
  duplicate scan, cleanup worker crash, stale owner, claim takeover, and
  terminal-response loss;
- same bytes under the same and different tenants with zero existence, timing,
  digest, receipt, rights, or association disclosure;
- accepted and stored sessions never reaching an empty state;
- exactly one empty terminal receipt and one causal audit event under replay and
  concurrency;
- bounded batch, backoff, rate-limit, circuit-breaker, starvation, and retry
  exhaustion behavior;
- capability-reference retirement without exposing secrets or reopening the
  reservation; and
- zero Storage deletion, original mutation, registration fabrication, duplicate
  job, Ready transition, provider call, publication, scheduling, or other
  external effect.

### Acceptance and task boundary

Task 31 is satisfied only when the source contract fixes all three invariants:

1. only a fresh server-time, tenant-scoped, generation-safe absence proof can
   terminally mark one reservation expired_empty, while accepted, stored,
   active, or uncertain work is preserved or reconciled;
2. one immutable cleanup identity, monotonically fenced owner, atomic winner,
   bounded scan and retry budget, and terminal receipt make expiry idempotent
   across concurrency, crashes, timeouts, cancellation, registration, and
   Storage races; and
3. capability retirement, tenant isolation, privacy, observability, retention
   separation, Needs Attention, and no-deletion or external-action locks remain
   intact.

Task 32 defines discovery and recovery for bytes stored without registration.
Task 33 closes the durable-intake authorization and isolation proof. Later
schema, RPC, worker, route, Client, and test tasks must materialize this contract
without weakening it.

Task 31 changes only this source contract. It performs no database, Storage,
production, Momo, model, provider, deletion, merge, deployment, publication,
scheduling, credential, external-account, or spending action.

## Task 32 stored-without-registration recovery contract

This section defines how Veroxa discovers and safely recovers a private original
that completed Storage transfer but has no accepted ingestion receipt. It uses
the Task 21 immutable object binding, Task 22 authoritative Storage observation,
Task 23 atomic registration boundary, Task 30 reconciliation operation, and Task
31 expiry winner. It never guesses a tenant, restaurant, rights record,
association, filename meaning, or menu identity from stored bytes.

### Root cause and protected invariant

The current design says stored_pending_intake is recoverable, but it does not yet
define an authoritative discovery index, candidate identity, eligibility
snapshot, fenced recovery ownership, exact outcome set, or safe treatment for
unbound and ambiguous objects. A broad Storage listing or heuristic orphan scan
could cross tenant boundaries, claim unrelated bytes, disclose object
existence, duplicate registration, bypass current rights, or delete evidence.

Recovery therefore protects this invariant:

> A stored original may be registered only through its exact pre-authorized
> tenant-scoped upload binding and current authority; otherwise it remains
> private, immutable, quarantined, and explicitly unresolved.

Discovery creates no product authority. It does not itself register, delete,
move, rename, disclose, decode, assess, enhance, associate, mark Ready, contact a
provider, publish, or schedule anything.

### Authoritative discovery sources

The primary discovery surface is a durable tenant-scoped expected-object index
created with the upload reservation. Each row binds the upload intent, session,
object identity, expected generation constraints, reservation version,
capability issuance, server times, and current reconciliation handle. Storage
completion observations and registration receipts update this index
transactionally or through append-only causal events.

Event-driven discovery consumes authenticated private Storage completion
evidence only after validating its repository-defined signature, bucket,
object-binding namespace, generation, and event identity. Event delivery is a
wake hint, not truth; a fresh Task 22 observation is always required.

A bounded periodic scan reconciles the expected-object index against:

- upload sessions in transferring, stored_pending_intake, reconciling, or a
  cleanup-conflict state;
- authoritative Storage observations that show a bound generation exists;
- registration attempts with no accepted receipt;
- Task 31 late-completion conflicts; and
- candidates whose earlier observation or registration result was uncertain.

The scan never enumerates a caller-selected tenant, arbitrary prefix, filename,
digest, or bucket. It never treats every unreferenced Storage object as
recoverable media. A separately bounded internal integrity scan may detect an
unbound private object, but it can only create a non-disclosing quarantine
exception; it cannot infer tenant or upload intent from path shape, metadata,
bytes, filename, timing, digest, or similarity.

### Immutable recovery candidate

One recovery candidate is identified by the exact:

- trusted tenant namespace and upload intent;
- upload session and immutable object binding;
- private bucket, object identity, observed generation or version, and trusted
  byte-length and content-digest evidence;
- authoritative Storage observation identity and version;
- registration idempotency binding and Task 30 reconciliation identity;
- current rights and restaurant-association instruction versions;
- expected receipt and processing-graph versions;
- discovery rule, recovery algorithm, and policy versions; and
- canonical semantic candidate hash.

The identity contains no private coordinate or media evidence in a Client,
Team, metric, log, tracker, or alert projection. Repeated events, scans,
timeouts, restarts, and authorized retries converge on the same candidate. A new
object generation, changed binding, or deliberate new upload creates a distinct
candidate and cannot overwrite or inherit the old candidate's evidence.

Candidate creation and its first causal Task 28 audit event are atomic. A
candidate is append-only: observations, attempts, version transitions,
quarantine, invalidation, and terminal outcomes are new records, never edits.

### Eligibility snapshot

Before recovery work, one transaction claims the candidate and captures expected
versions. The worker then obtains a fresh tenant-scoped snapshot proving:

1. the exact upload session and object binding still exist and agree;
2. the authoritative Storage observation is stable for the same generation,
   byte length, trusted digest, and completion evidence;
3. no accepted ingestion receipt already exists;
4. no other current Task 30 reconciliation owner or terminal outcome conflicts;
5. current authorization permits internal registration recovery;
6. current rights evidence permits durable intake and has not been revoked,
   expired, superseded, or placed on hold;
7. the restaurant-association instruction is current, explicitly unassociated,
   or safely deferrable without guessing;
8. quarantine, retention, disposition, security, and integrity state permit
   recovery; and
9. the required schema, transaction, outbox, audit, and policy versions are
   supported.

A browser assertion, path convention, original filename, user metadata, cached
HEAD, list response, upload event alone, previous scan, or object similarity is
not sufficient. Unavailable, stale, changing, mismatched, or contradictory
evidence is uncertainty and cannot be converted into registration success.

### Deterministic outcomes

The snapshot produces exactly one safe outcome:

- **already_accepted** — the canonical receipt exists; return it and close the
  candidate without new registration or work.
- **recover_registration** — the exact binding, stable original, current
  authority, rights, and supported versions pass; invoke the existing Task 30
  reconciliation operation and Task 23 atomic registration transaction.
- **wait_for_transfer** — a valid transfer claim remains live or the object is
  not yet stably complete; defer with bounded server-time eligibility.
- **wait_for_authority** — identity is proven but current rights,
  authorization, or association instruction does not permit registration; keep
  the original private and immutable without fabricating association.
- **quarantine_conflict** — generation, digest, binding, tenant, collision,
  security, retention, or version evidence conflicts; disable use and preserve
  all evidence.
- **needs_attention** — observation remains uncertain, a permanent but
  operator-resolvable condition exists, or the bounded recovery budget is
  exhausted.
- **proven_absent** — authoritative generation-safe evidence proves the
  candidate's bound object does not exist and no accepted receipt exists;
  append a safe absent result without creating or deleting anything.

Only recover_registration may invoke atomic intake, and it delegates to the one
existing reconciliation identity. Discovery never creates a parallel
registration path, backfills a partial receipt, or directly inserts intake,
rights, association, job, event, artifact, or Ready rows.

### Fenced single-owner recovery

Each candidate uses a monotonically increasing claim fence with owner,
claimed_at, heartbeat_at, lease_expires_at, expected candidate version,
expected observation version, attempt, and retry eligibility. Claim, heartbeat,
outcome, and terminal commit use compare-and-set. A stale, expired, or
superseded worker cannot observe new evidence and commit under an old fence.

Takeover occurs only after server time proves lease expiry and no newer fence
exists. The new owner re-reads every eligibility fact. Crash before claim writes
nothing. Crash after claim is recoverable. Crash before registration commit
leaves no partial intake because Task 23 is atomic. Crash after registration
commit or response loss resolves through Task 30 and returns the existing
receipt. A late worker is rejected before state mutation.

Candidate success commits only after exact receipt readback proves the receipt,
original binding, rights version, association version, outbox job, audit event,
and canonical hashes agree. Success cannot be inferred from an HTTP code,
Storage presence, a worker message, or a partial row set.

### Concurrency and winner rules

The canonical registration transaction is the winner boundary:

- a Client retry or another worker that commits first returns already_accepted;
- concurrent event and scan discovery collapse to one candidate;
- a newer Storage generation invalidates the older candidate and prevents
  attachment of changed bytes;
- a Task 31 empty-expiry result followed by late bytes creates a recovery
  conflict, never deletion or silent reuse of the closed reservation;
- rights revocation, expiry, supersession, association change, authorization
  loss, quarantine, or hold before commit prevents stale-authority success;
- a change immediately after commit preserves immutable receipt history and
  creates the applicable append-only invalidation or downstream eligibility
  change;
- exact duplicate bytes under another intake or tenant remain separate logical
  candidates and reuse at most the Task 29 neutral pixel-observation cache after
  independent acceptance; and
- cancellation cannot remove or hide stored bytes and cannot override an
  accepted receipt.

One object generation can produce at most one accepted intake receipt and one
initial processing job for the canonical operation. One intake can bind at most
one immutable original generation. Conflicts fail closed rather than choosing
the first convenient row.

### Bounded discovery, retries, and load

Periodic scans use indexed due state and a stable opaque cursor. Work is
partitioned into bounded tenant-safe ranges and claimed with skip-locked or an
equivalent non-overlapping primitive. Policy fixes maximum candidates per batch,
Storage observations per candidate, transaction duration, concurrent workers,
retry attempts, wall-clock age, and total recovery time.

Typed transient database, observation, or transport failures use durable
exponential backoff with jitter. Rate limiting, circuit breaking, queue delay,
browser activity, or worker restart cannot reset the candidate age or attempt
budget. Proven conflict, unsupported version, authorization failure, revoked
rights, or collision does not spin. Exhaustion creates one Needs Attention
outcome with a safe owner.

A hot tenant cannot starve others, and an empty scan cannot prove system-wide
absence. Event-driven wake and periodic scan are complementary: loss or
duplication of either mechanism must converge without lost stored originals or
duplicate registration.

### Isolation, privacy, and restaurant-general boundaries

RLS and narrowly named security-definer functions derive tenant and worker scope
from trusted context. Callers cannot supply a foreign tenant, path, digest,
generation, receipt, association, rights record, or candidate identity. Service
workers receive only the claimed opaque candidate and the minimum evidence
needed for recovery.

Client projection exposes a stable safe handle and one of Checking, Upload
Complete, or Needs Attention with a safe next action. It never reveals Storage
coordinates, digests, rights internals, other candidates, worker ownership,
quarantine reason, or foreign existence. Team sees only authorized restaurant
exceptions and sanitized causal evidence.

Object pixels, filenames, path segments, metadata, duplicate matches, or
restaurant history never establish restaurant association, menu item,
ingredient, price, availability, current offering, or public copy. Recovery
preserves an explicitly unassociated state. Neutral pixel observations may be
computed only by later authorized processing after durable intake and never
supply truth or authority during recovery.

### Retention and deletion boundary

Stored-without-registration is a recoverable or quarantined private original,
not garbage. Discovery age, abandoned browser, expired reservation, duplicate
bytes, revoked rights, failed registration, cost pressure, or Needs Attention
does not authorize byte deletion, overwrite, relocation, public exposure, or
cross-tenant coalescing.

Any later disposition requires the separate exact generation, tenant, rights,
retention, hold, and controller or actor authority already defined by the
conservative retention contract. Until that authority is independently present,
all possible originals and their evidence remain private, immutable, and
recoverable.

### Audit and observability

Every discovery, claim, observation, deferral, registration invocation,
conflict, takeover, success, quarantine, absence, and Needs Attention outcome
uses the Task 28 correlation envelope. Metrics use bounded-cardinality classes
for candidate age, discovery source, outcome, claim contention, retry,
observation uncertainty, rights or authorization block, registration replay,
quarantine, and recovery latency.

Alerts distinguish discovery lag, growing uncertain inventory, repeated stale
owners, registration ambiguity, and policy-version drift. No metric, log, trace,
alert, tracker comment, or user projection contains tenant name, account,
object path, signed URL, digest, raw metadata, media bytes, token, credential,
provider payload, or private incident identifier.

### Required deterministic proofs

Verification covers:

- Storage completion before database registration, response loss, transaction
  rollback, event loss, duplicate event, out-of-order event, scan-only
  discovery, and event-plus-scan discovery;
- exact accepted replay, concurrent first registration, concurrent Client and
  worker recovery, worker crash before and after commit, stale claim, heartbeat
  loss, lease takeover, and terminal-response loss;
- object absent, stable complete, partial, changing, wrong generation, wrong
  digest, collision, observation timeout, unavailable Storage, and eventual
  consistency simulation;
- rights and authorization valid, revoked, expired, superseded, changed during
  recovery, and restored later under a new append-only version;
- associated, explicitly unassociated, stale association, and unsupported
  inferred association with zero guessing;
- expiry racing transfer, late bytes after expired_empty, cancellation,
  quarantine, legal hold, retention conflict, and zero unsafe deletion;
- identical bytes in different sessions and tenants with independent receipts,
  rights, association, audit, retention, and zero existence or timing
  disclosure;
- bounded batching, stable cursor, fairness, backoff, circuit breaker, retry
  exhaustion, and one Needs Attention owner;
- one immutable original, one receipt, one outbox job, one causal audit path,
  and zero partial backfill under every replay and concurrency case; and
- zero decode, assessment, enhancement, Ready, provider, publication,
  scheduling, credential, external-account, or other consequential action.

### Acceptance and task boundary

Task 32 is satisfied only when the source contract fixes all three invariants:

1. event and scan discovery converge on one immutable tenant-scoped candidate
   only from the expected-object index and fresh authoritative generation-safe
   Storage evidence, with unbound or ambiguous objects quarantined rather than
   guessed;
2. one fenced owner delegates eligible recovery to the canonical Task 30 and
   Task 23 path, so replay, concurrency, crashes, expiry, version changes, and
   response loss yield one complete receipt and job or a safe explicit
   non-success outcome; and
3. authorization, rights, unassociated state, tenant isolation, privacy,
   observability, bounded load, retention, no-deletion, and no-external-action
   locks remain intact.

Task 33 defines the complete durable-intake authorization and isolation proof.
Later schema, RPC, worker, route, Client, and test tasks must materialize this
contract without weakening it.

Task 32 changes only this source contract. It performs no database, Storage,
production, Momo, model, provider, deletion, merge, deployment, publication,
scheduling, credential, external-account, or spending action.

## Task 33 durable-intake authorization and isolation contract

This section closes the design phase for durable intake by defining one
end-to-end authorization, tenant-isolation, and privilege-separation contract
across reservation, private Storage transfer, authoritative observation,
registration, receipts, outbox work, expiry cleanup, and recovery. Later schema,
RPC, policy, route, worker, and test tasks must implement this boundary exactly.

### Root cause and protected invariant

Tasks 21–32 each require tenant scope and current authority, but the program does
not yet contain one complete actor matrix, trust-boundary model, row and object
ownership rule, privileged-function contract, time-of-check/time-of-use rule, or
negative isolation proof spanning the whole intake lifecycle. Scattered checks
can still leave gaps between browser, route, database, Storage, worker, and
recovery paths.

The complete invariant is:

> No caller can read, create, bind, advance, recover, invalidate, or infer
> another tenant's intake, and no privileged component may act beyond the exact
> server-derived subject, tenant, operation, generation, purpose, and current
> authority it was given.

Authorization is evaluated at every consequential internal boundary. A prior
reservation, signed capability, membership check, rights record, receipt,
worker claim, or Team role is evidence for its own step only and never a
permanent bearer of broader authority.

### Actors and trust classes

The design recognizes these distinct trust classes:

- **unauthenticated caller** — may reach only public non-sensitive surfaces and
  receives no intake existence oracle;
- **authenticated Client principal** — a restaurant user with a current session
  and current membership, limited to safe actions and projections for one
  server-derived tenant;
- **authorized Team principal** — an internal user with an explicit current
  restaurant-scoped assignment and least-privilege diagnostic projection; Team
  cannot impersonate Client confirmation or create restaurant truth;
- **application server route** — validates the user session, derives tenant and
  actor, applies request limits and schema checks, and invokes only named
  least-privilege RPCs;
- **intake transaction function** — a narrowly scoped security-definer boundary
  that derives trusted context, rechecks all bindings and current versions, and
  performs one atomic operation;
- **Storage capability issuer** — creates a short-lived private capability for
  one exact immutable object binding after current authorization;
- **recovery or cleanup worker** — receives one opaque claimed identity and
  monotonically fenced lease, never a general browser-accessible service role;
- **processing worker** — receives only an accepted intake and exact stage
  claim; durable intake does not grant provider or external-action authority;
  and
- **release or operations controller** — governs release evidence and separately
  authorized exceptional actions, but cannot bypass product tenant or rights
  checks.

These trust classes are not interchangeable. Client tokens are never service
credentials. Team identity is not restaurant identity. A service-role secret is
never delivered to the browser. Database ownership is not runtime authorization.
Release authority is not tenant data authority.

### Server-derived authorization context

Every application and RPC boundary constructs one immutable request context
from trusted authentication and database state:

- authenticated subject and session identity;
- authentication method, issued-at, and expiry;
- actor class and current role;
- server-derived tenant and membership version;
- exact requested operation and purpose;
- upload intent, session, object binding, and semantic idempotency identity;
- current rights and restaurant-association instruction versions where
  applicable;
- policy, schema, rollout, and authorization-rule versions;
- correlation root and server time; and
- least-privilege result projection.

Client-supplied tenant, restaurant, role, owner, path, bucket, object generation,
rights version, association, receipt, worker, or policy claims are treated only
as untrusted lookup inputs and must match the server-derived context. A mismatch
fails closed before existence-sensitive data is returned.

Authentication success alone is insufficient. Every request revalidates current
membership, account status, tenant state, operation permission, and any required
step-up or freshness policy. Revocation, suspension, tenant reassignment,
session expiry, or role change takes effect on the next boundary and invalidates
stale capabilities according to their narrowly bounded semantics.

### Authorization matrix

The default is deny. The allowed durable-intake actions are:

- Client may create an upload intent, receive a private one-object transfer
  capability, report transfer progress through the safe route, request
  registration reconciliation using the same operation handle, and read its
  own safe status and receipt projection.
- Client may not list bucket contents, select an arbitrary object path, update
  or overwrite an original, choose a tenant, call privileged tables or
  functions directly, inspect worker state, read another user's pending intake,
  associate from pixels, mark Ready, or perform external actions.
- Team may read a sanitized exception-first timeline for an explicitly assigned
  restaurant and provide only separately authorized Team decisions at later
  stages. Team may not confirm restaurant details, create or alter an original,
  invent rights or association, invoke generic recovery, enumerate tenant
  Storage, or turn a diagnostic action into publication.
- Intake server functions may reserve, observe, register, reconcile, expire, or
  read only the exact operation named by their contract. Each function has its
  own grant and cannot be used as a generic data-access endpoint.
- Recovery and cleanup workers may claim only due opaque candidates selected by
  server policy, re-read current eligibility, and commit through the same
  canonical functions. They may not browse tenants or objects.
- Processing workers may consume only an accepted outbox job and cannot mutate
  intake identity, original binding, rights history, association history, or
  external systems.
- Database and Storage administrators remain operational trust principals whose
  access is governed outside product runtime; their technical capability is not
  represented as application authorization or used by browser code.

Any action absent from the matrix is forbidden until a later reviewed contract
explicitly adds it.

### Row ownership and RLS model

Every durable-intake row carries one immutable tenant key derived at creation
from trusted context. Related rows also bind their exact parent identity and
version. The tenant key, upload-intent namespace, session, object binding,
receipt, rights lineage, association lineage, outbox job, cleanup identity, and
recovery candidate cannot be reassigned.

RLS is enabled and forced on every browser- or application-reachable durable
intake table. Policies are explicit per operation and do not rely on a broad
authenticated role check. Client SELECT returns only the safe same-tenant
projection required for its own operation. Direct Client INSERT, UPDATE, and
DELETE on authoritative tables are denied; named RPCs own mutations.

Team policies require both Team role and a current explicit tenant assignment.
No global Team wildcard is assumed. Worker access uses dedicated RPCs and exact
claims rather than disabling RLS for arbitrary queries. Security-definer
functions set a fixed safe search path, fully qualify objects, validate caller
class, derive tenant, and revoke PUBLIC execution.

Foreign keys, unique constraints, checks, and transaction predicates enforce
tenant agreement across parent and child rows even if a policy or application
bug attempts a cross-tenant reference. A same opaque identifier under two
tenants is either impossible by design or remains namespace-separated without
cross-tenant lookup.

### Private Storage boundary

The original bucket is private. A Client receives only a short-lived capability
for one server-generated object binding under its current tenant. The capability
authorizes initial creation under exact size, media-type, expiry, and immutable
generation constraints. It does not authorize list, arbitrary read, UPDATE,
upsert, move, copy, overwrite, or DELETE.

Storage policy derives the authenticated tenant and validates the server-issued
binding; path shape alone is never authority. Object owner metadata, tenant
metadata, reservation identity, and expected generation must agree with the
database binding. The browser cannot set trusted owner or tenant metadata
independently.

Post-transfer observation, download for trusted verification, and recovery use
server-only named paths with current binding checks. Signed URLs are
least-privilege, short-lived, purpose-bound, and never logged or persisted in
receipts. Capability expiry does not prove session expiry, object absence, or
deletion eligibility.

Original immutability is enforced across Storage policy, database binding, and
registration transaction. A second write at the same logical identity fails
closed. A new deliberate upload receives a new binding even when bytes are
identical.

### Named privileged functions

Every security-definer function has one semantic purpose, strict input schema,
explicit caller allowlist, fixed search path, bounded work, and a result
projection that exposes no more than required. At minimum, separate functions
own:

- upload-intent reservation and capability issuance;
- authoritative Storage-complete observation;
- atomic durable registration and accepted-receipt replay;
- intake status projection;
- registration reconciliation claim and commit;
- reservation-expiry cleanup claim and commit;
- stored-without-registration discovery claim and recovery commit; and
- outbox job claim and fenced stage transition.

A function may not accept a caller-selected tenant or generic table name, SQL
fragment, path prefix, bucket, role, or policy bypass. It validates exact
idempotency and object bindings, obtains locks in a documented order, sets
timeouts and row limits, and returns a versioned typed result.

Execution grants are minimal and tested. PUBLIC, anonymous, broad authenticated,
and unintended service roles have no EXECUTE. Function owners are non-login
migration identities where supported. Application roles cannot ALTER policies,
functions, ownership, grants, or trusted metadata.

### Time-of-check/time-of-use and version invalidation

Authorization is not cached across a state-changing transaction. Every
registration, reconciliation, cleanup, recovery, outbox claim, stage start, and
stage commit rechecks the current:

- authenticated or worker caller class;
- tenant and membership version;
- upload session and object binding;
- original generation and integrity observation;
- rights status and version;
- restaurant-association instruction and version;
- quarantine, hold, retention, and disposition state;
- schema, workflow, policy, and rollout versions; and
- required operation-specific authority.

The transaction locks or compare-and-sets the versions it proves. A concurrent
revocation, reassignment, supersession, generation change, or policy change has
one deterministic winner. Stale work cannot commit after losing. If a change
occurs after an immutable receipt commit, the receipt remains history while an
append-only invalidation or changed downstream eligibility prevents stale use.

Rights and association are never inferred from authentication or Storage
ownership. Rights allow a specific use under current evidence; association
identifies a separately verified restaurant instruction or an explicit
unassociated state. Neither grants the other.

### Enumeration and side-channel resistance

Foreign, malformed, unauthorized, expired, and nonexistent identifiers return
the same safe error class, bounded response shape, and comparable code path
where practical. No response reveals whether a tenant, object, digest, receipt,
email, membership, rights record, association, candidate, or worker claim
exists outside the caller's scope.

Rate limits apply per authenticated subject, tenant-safe operation class, and
network risk without exposing other tenants' activity. Pagination uses opaque
same-tenant cursors. Search, filters, ordering, counts, export, metrics, and
error messages cannot become cross-tenant oracles.

Digest equality and Task 29 cache reuse occur only behind the server boundary.
No Client or Team endpoint supports digest lookup or reports foreign duplicate
status, reference count, model result, timing, or retention state.

### Browser, route, worker, and secret separation

The browser holds only its authenticated session, one safe operation handle,
and a short-lived one-object transfer capability when needed. It never receives
database service credentials, provider keys, controller tokens, worker leases,
raw Storage coordinates after the transfer boundary, or privileged function
ownership.

The server route validates content type and size, uses CSRF and origin
protections where applicable, rate-limits requests, derives trusted context,
and forwards only normalized versioned inputs. Server logs redact authorization
headers, cookies, signed URLs, object coordinates, digests, media bytes, and raw
errors.

Workers use separate least-privilege credentials, isolated execution identities,
short-lived claims, and monotonically fenced ownership. Worker credentials do
not grant arbitrary tenant enumeration or browser-facing access. Secret
rotation invalidates future use without rewriting immutable receipts. Secrets
are never stored in source, database rows, artifacts, audit events, tracker
comments, or user projections.

### Client and Team projections

Client sees only restaurant-appropriate states: Uploading, Upload Complete,
Checking, Preparing, Veroxa Ready, or Needs Attention, plus safe retry or next
steps. Durable-intake internals such as object path, digest, row identity,
worker, lease, policy, rights detail, association internals, quarantine cause,
or foreign status are hidden.

Team sees only authorized restaurant exceptions and the minimum sanitized
timeline needed to diagnose or review. Team cannot use this projection to
confirm restaurant truth, mutate intake, bypass rights, change an original, or
trigger external action. Restaurant Profile confirmation remains a Client
responsibility; connected platforms remain irrelevant to pre-Ready intake and
processing.

Every projection is server-computed from current state, versioned, tenant
scoped, and covered by RLS plus application authorization. Client-supplied
filters cannot widen scope.

### Failure, ambiguity, and fail-closed behavior

Authentication outage, token ambiguity, membership lookup failure, RLS
uncertainty, policy-version mismatch, missing rights, stale association,
Storage-observation failure, inconsistent tenant keys, unsupported schema, or
privileged-function error never falls back to a broad role, service key, direct
table query, public URL, or guessed association.

The system preserves the private original and append-only evidence, returns a
safe retryable or Needs Attention result, and records a sanitized owner.
Authorization failure does not delete, disclose, mark empty, register partial
state, fabricate Upload Complete, enqueue work, or mark Ready.

Break-glass access is outside normal product authorization and requires a
separate exact-target, time-bounded, least-privilege, audited receipt. This
design does not grant it.

### Verification and negative-proof matrix

The implementation must prove:

- anonymous, expired-session, revoked-session, wrong-role, suspended-user,
  removed-member, and tenant-reassigned requests fail closed;
- each Client action succeeds only for its exact tenant and operation, while
  foreign session, object, receipt, rights, association, cleanup, recovery, and
  outbox identifiers reveal nothing;
- Team requires an explicit current assignment and cannot confirm restaurant
  details, mutate originals, call intake mutations, or inspect an unassigned
  restaurant;
- every authoritative table has RLS enabled and forced, no unintended permissive
  policy, no direct Client mutation, and no cross-tenant foreign-key path;
- every privileged function has fixed search path, fully qualified objects,
  strict grants, no PUBLIC execute, bounded inputs, safe result, and a negative
  caller test;
- private Storage denies list, foreign read, arbitrary path, UPDATE, upsert,
  copy, move, overwrite, and DELETE while allowing only the exact initial
  authorized transfer;
- object metadata and database binding mismatch, wrong generation, changed
  digest, and path substitution fail closed;
- membership, rights, association, quarantine, hold, object generation, policy,
  and rollout changes before, during, and after every transaction have one
  deterministic winner and reject stale commits;
- concurrent same-tenant replay converges while cross-tenant same key, same
  opaque ID, and identical bytes remain isolated;
- event, scan, cleanup, recovery, and worker paths cannot use a service
  credential to enumerate or operate outside one claimed identity;
- malformed identifiers, nonexistent foreign identifiers, and real foreign
  identifiers have the same safe response class without timing, count, cache,
  or error-detail leakage;
- signed URLs, service keys, cookies, auth headers, digests, paths, media bytes,
  private metadata, and raw errors are absent from logs, metrics, traces,
  artifacts, and tracker evidence;
- authenticated Client and Team browser tests cover two or more tenants, stale
  sessions, refresh, navigation, retry, concurrency, and mobile projections;
- database integration tests run under anonymous, Client, Team, server, worker,
  migration-owner, and unintended roles and compare exact grants and policies;
  and
- no authorization path grants Ready, Team approval, provider execution,
  publication, scheduling, deletion, deployment, merge, credential change,
  external-account action, or spending.

Isolation proof must include positive same-tenant cases and negative cross-tenant
cases for every row family, RPC, Storage operation, event, scan, status
projection, recovery outcome, and audit projection. A single happy-path RLS test
or service-role-only test is insufficient.

### Acceptance and task boundary

Task 33 is satisfied only when the source contract fixes all three invariants:

1. every actor, row, object, RPC, route, worker, capability, and projection is
   default-deny, least-privilege, server-derived, tenant-bound, and unable to
   enumerate or act across tenants;
2. current membership, binding, generation, rights, association, quarantine,
   retention, policy, and operation authority are transactionally rechecked so
   revocation and concurrency reject stale work without losing immutable
   evidence; and
3. the complete positive and negative proof matrix covers browser, database,
   Storage, RPC, worker, recovery, cleanup, secret, privacy, and side-channel
   boundaries while preserving all no-deletion and no-external-action locks.

Task 34 begins schema implementation. Tasks 34–47 must materialize and verify
this durable-intake design before downstream processing implementation starts.
No later implementation may weaken this matrix to make a test or deployment
pass.

Task 33 changes only this source contract. It performs no database, Storage,
production, Momo, model, provider, deletion, merge, deployment, publication,
scheduling, credential, external-account, or spending action.
