<!-- veroxa-source-erratum:ERR-T026-DIGEST-BOUNDARY-001 -->
# ERR-T026-DIGEST-BOUNDARY-001 — Durable-receipt digest boundary

## Authority and exact source identity

This append-only source erratum is governed by locked Veroxa Program Control
v5 issue #234. It is intentionally separate from the historical release design
and does not edit, replace, or reinterpret that file outside the narrow conflict
resolved below.

- Program: `momo-upload-ready-reliability-repair-20260827`
- Control revision: `5`
- Tracker: issue `#234`
- Tracker body SHA-256: `94a1e308ec70808b9c52e6586fc8b67ab1561bfa77a7e0aa32f5099b4f1900bc`
- Erratum ID: `ERR-T026-DIGEST-BOUNDARY-001`
- Erratum authority digest: `214c129b8f11f4c2409e199a37b80f0dc7595b736efe24a9184776c94ff44ca3`
- Exact source candidate: `391673f11a6f6513496c29b783baae2a1126e97c`
- Branch: `fix/momo-upload-ready-reliability-20260827`
- Draft pull request: `#228`
- Historical contract retained unchanged:
  `artifacts/veroxa/docs/release/MOMO_UPLOAD_READY_RELIABILITY_REPAIR.md`
- First incomplete numbered task after this repair: T036,
  `24820394f6277f863f269570a49b8e21d14b984f106158481679ec70c181cf19`

This erratum is normative only where the isolated Task 26 full-byte-SHA clause
conflicts with the controlling Tasks 20–23 intake boundary. All compatible
clauses, task numbers, task order, security controls, and authority boundaries
remain unchanged.

## Proven conflict

At exact candidate `391673f11a6f6513496c29b783baae2a1126e97c`, the
historical contract contains these mutually incompatible requirements:

1. **Task 20, lines 930–945:** full-object download and full-byte SHA-256
   computation are explicitly deferred after acknowledgment; the synchronous
   request must not perform or wait for them.
2. **Task 21, lines 1030–1063:** the accepted object is pinned by its immutable
   logical generation and Task 22 observation. A later full-byte digest belongs
   to asynchronous verification and duplicate classification. Browser hashes,
   entity tags, metadata, and client-returned Storage payloads are not byte
   identity.
3. **Task 22, lines 1185–1205 and 1238–1249:** provider checksums and entity
   tags are opaque comparison tokens, not assumed full-object digests. The
   accepted observation deliberately does not download the object or compute
   the canonical content digest; that work remains browser-independent and
   asynchronous after durable intake.
4. **Task 23, lines 1496–1504:** the atomic registration transaction performs no
   full-byte download or digest and enqueues only one internal durable work
   identity.
5. **Task 26, lines 2035–2074:** the immutable receipt is committed in that same
   Task 23 transaction, while one bullet at line 2055 requires its canonical
   payload to bind a server-computed full-byte SHA-256 that cannot yet exist.

No implementation can satisfy all five statements by treating a client hash,
browser hash, entity tag, provider checksum, object metadata, path, filename,
signed-upload response, or pending record identity as the unavailable digest.
A placeholder is not a digest, and later mutation of an accepted receipt would
violate receipt immutability.

## Selected authoritative boundary

The following rule supersedes only the contradictory pre-acknowledgment
full-byte-SHA requirement:

1. Atomic acceptance binds the exact authorized tenant, restaurant, actor,
   upload intent, upload session, Task 21 object binding and immutable logical
   generation, complete immutable Task 22 point observation, observed byte
   length and MIME class, all policy-required opaque provider/catalog
   comparison tokens, current rights instruction, current restaurant
   association instruction, initial internal processing job, correlation root,
   schema and policy versions, server acceptance time, and canonical receipt
   hash.
2. The accepted receipt records the semantic digest-evidence state
   `pending_async_verification`. At acknowledgment it contains no asserted,
   inferred, substituted, or provisional full-byte digest.
3. `Upload Complete` continues to mean that the atomic durable receipt exists.
   It proves the exact stored logical generation and observation binding,
   recoverable original lineage, rights, association instruction, and internal
   handoff. It does not prove full-byte digest verification, decode, media
   safety, duplicate classification, quality, AI assessment, Ready, Approval,
   provider execution, or publication.
4. The first browser-independent verification stage uses a narrowly authorized
   server path to download or stream the exact accepted logical generation,
   computes full-object SHA-256 over those bytes, and appends one separate
   immutable authoritative digest-evidence record.
5. That record binds the exact tenant, restaurant, receipt, intake, object
   binding, logical generation, Task 22 observation, correlation root,
   verification policy and implementation versions, server times, and canonical
   evidence hash. It never mutates, regenerates, replaces, or broadens the
   accepted receipt.
6. Work requiring canonical byte identity, including exact-byte duplicate
   classification, waits for the appended authoritative evidence. A mismatch,
   changed generation, unavailable byte stream, uncertain result, or integrity
   conflict enters governed recovery or `needs_attention`; it never rewrites
   acceptance, deletes bytes, creates a replacement upload, grants Ready, or
   grants an external action.

The rejected alternative is any full-object download or digest computation
before acknowledgment. That alternative would violate the locked latency,
browser-independence, and no-synchronous-media-work contracts.

## Prohibited digest shortcuts

The following values remain evidence inputs only and must never be promoted to
the authoritative full-byte SHA-256 without an independently reviewed contract
and proof of the exact algorithm and byte scope:

- a client-computed or browser-computed hash;
- an entity tag, provider checksum, catalog token, generation token, or version
  token;
- declared or observed size and MIME type;
- object metadata, object path, bucket coordinate, filename, extension, signed
  URL, signed-upload result, or upload-progress result;
- a digest placeholder, all-zero digest, pending digest row ID, canonical
  metadata hash, receipt hash, request hash, or observation hash; and
- a digest from another tenant, intake, receipt, logical generation, duplicate,
  prior upload, or similar-looking media item.

No retry, reconciliation, migration, RPC, worker, test fixture, or operational
shortcut may weaken this rule to make T036 or a hosted check pass.

## Revalidation impact

The prior T001–T025 evidence remains historical and unchanged. T026 and every
materially dependent T027–T035 contract or implementation proof must be read
again under this erratum before T036 resumes. Revalidation is append-only; it
does not edit earlier tracker comments or historical source.

| Task | Required revalidation |
|---|---|
| T026 | The accepted receipt binds generation and immutable observation and records `pending_async_verification`; it does not claim an unavailable full-byte digest. Receipt identity, accepted-at time, canonical hash, and history remain immutable. |
| T027 | The one initial browser-independent processing job carries the exact receipt, generation, observation, and digest-pending state. Its first verification work may append digest evidence, but no digest-dependent work, provider action, or duplicate charge may start first. |
| T028 | The correlation/audit graph records digest verification pending, authoritative digest evidence appended, and mismatch/uncertainty outcomes as exact-once append-only events. Telemetry is never command or digest authority. |
| T029 | Exact-byte duplicate classification waits for authoritative post-ack digest evidence. Client hashes and provider tokens cannot consolidate identities, rights, associations, receipts, or tenant lineage. |
| T030 | Registration replay treats `accepted` plus digest pending as the same successful durable receipt. It does not repeat upload, registration, or digest work and cannot change the receipt. |
| T031 | An accepted receipt is never eligible for `expired_empty` or cleanup merely because digest evidence is pending, late, mismatched, or uncertain. No digest state authorizes deletion. |
| T032 | For the pre-acceptance recovery path, the `content-digest evidence` and stable `trusted digest` phrases at historical lines 3515 and 3540 are superseded by exact generation plus immutable Task 22 observation, length, MIME class, and opaque comparison tokens. Stored-without-registration recovery delegates to the canonical Task 23 transaction without requiring a digest. Once accepted, it schedules the same post-ack verification boundary without inventing or copying a digest. |
| T033 | Digest verification uses one least-privilege, tenant-bound, generation-bound server claim. Cross-tenant reads, browser/service credential leakage, broad enumeration, and digest substitution fail closed. |
| T034 | The applied-history candidate migration remains byte-unchanged. Any digest-evidence table, key, relation, immutability trigger, or proof constraint is authored only in a later forward migration. |
| T035 | The exact eight-state upload model remains unchanged. `pending_async_verification` is receipt/evidence semantics, not a ninth upload-session state; accepted receipt/history rows remain immutable. |

Revalidation may carry a prior result only when exact readback proves that result
is compatible with this boundary. A materially dependent claim that assumed a
pre-ack digest must be corrected and re-proved; it is never silently imported.

## Receipt and history immutability

- The accepted receipt is append-only evidence of the Task 23 transaction and
  is never edited, deleted, regenerated, or made to describe later processing.
- Digest evidence is a separate append-only record with its own server-issued
  identity, semantic idempotency key, policy version, evidence hash, and audit
  event.
- Exact replay returns the same accepted receipt and, after verification, the
  same digest-evidence identity. Concurrent first use has one database winner.
- A different tenant, receipt, intake, object binding, logical generation,
  observation, verification version, or computed digest under the same key is a
  durable conflict and cannot be repaired by selecting either value.
- Digest mismatch or invalidation preserves the private original, receipt,
  rights, association, correlation, and complete audit lineage.
- No digest record establishes restaurant identity, menu truth, ingredients,
  ownership, rights, association, Ready, Team approval, retention disposition,
  deletion authority, or external-action authority.

## Unchanged hard locks

This erratum is source-and-control only. It authorizes no database migration
application, Supabase production mutation, merge, deployment, Sites production
mutation, Momo or customer-data action, deletion, publishing, scheduling,
provider or external-account action, credential change, or spending.

T112, T113, T116, T117, T133, T134, and T139 retain their exact separate
authority gates. No Momo mutation occurs before T117 and its T116 receipt. PR
#224 remains donor evidence only. Security, privacy, tenant isolation, data
integrity, review, CI, exact-head release checks, restaurant-general behavior,
and every external-action lock remain fully binding.

## Source-erratum repair acceptance checks

The source/control repair for ERR-T026-DIGEST-BOUNDARY-001 is complete, and
T036 may resume, only when all of the following are evidenced on one exact
candidate head:

- [ ] This erratum exists as a new source artifact and its fixed identity,
      tracker body hash, erratum authority digest, branch, PR, and predecessor
      candidate match exact readback.
- [ ] The historical
      `MOMO_UPLOAD_READY_RELIABILITY_REPAIR.md`, T001–T035 tracker evidence, and
      existing migration files are byte-unchanged.
- [ ] T026 and materially dependent T027–T035 evidence have append-only
      revalidation receipts that cite this erratum and identify any corrected
      claim without changing task order or inventing completion.
- [ ] Source and policy checks reject documentation that requires or claims a
      pre-ack full-byte digest, treats a provider/client value as authoritative,
      adds a ninth upload state, or permits mutation of the accepted receipt.
- [ ] All applicable source/policy checks and four fresh exact-head hosted
      checks pass after release-ledger reconciliation.
- [ ] No production, database, provider, customer-data, merge, deployment,
      publication, scheduling, credential, deletion, or spending action occurs.

The source repair does not require the still-incomplete T036 RPC, its forward
schema migration, concurrency proof, or the later post-ack verification worker
to exist before T036 starts. Requiring those artifacts here would create a
circular gate and violate the preserved task order.

## Forward implementation obligations carried into T036 and later

The following remain mandatory acceptance obligations for their ordered
implementation tasks. They are not evidence that those incomplete tasks have
already passed:

- T036 records `pending_async_verification` while atomically committing the
  exact generation, observation, rights, association, job, root, receipt, and
  accepted state—or commits none.
- Exact replay and concurrent first use return one immutable receipt and create
  no duplicate intake, instruction, job, event, digest operation, charge, or
  external side effect.
- The ordered post-ack verification implementation computes SHA-256 from the
  exact accepted byte stream under server authority and appends one immutable
  evidence row and matching audit event; it does not update the receipt.
- Wrong tenant, wrong generation, changed observation, stale claim,
  client/browser hash, unproved provider token, timeout, digest mismatch, and
  uncertain byte read fail closed with sanitized outcomes and no cross-tenant
  disclosure.
- Digest mismatch or uncertainty reaches governed recovery or
  `needs_attention` without revoking durable acceptance, deleting bytes,
  repeating the upload, granting Ready, or invoking any external action.
- Canonical and generated migration mirrors remain exact byte matches for every
  new forward migration, and no applied migration is rewritten.

Passing this erratum repair authorizes only resumption of T036 under the same
source-only authority. It is not a production migration receipt, deployment,
merge, Momo recovery, Ready decision, or external-action authorization.
