# Current Milestone — Outcome-Only Team Ready Review

<!-- MOMO_CHECKLIST_READINESS_ACTOR_RECONCILIATION_20260826_BEGIN -->
## Current release repair

PR #220 is merged, but the checklist retirement is not live. Production's
populated readiness row exercised the existing readiness actor guard, so the
database migration failed and rolled back atomically. Production remains on
Sites v75 and 69 migrations with the checklist unchanged; Momo's verified owner
account and all 18 owner-confirmed details remain intact.

The corrective candidate keeps the security guard fully enforced. It removes
the trigger only within migration 70's transaction while the retired readiness
identity is renamed and evidence is reconciled, recreates the same guard before
commit, and fails if restoration is not proven. PR #221's first hosted database
run showed that its added row was positioned after the frozen rehearsal's
intentional tenant cleanup. The workflow now recreates and validates the exact
Momo Team/owner actor boundary, seeds the missing production-shaped legacy row,
applies migration 70, and cleans the deterministic fixture afterward.

The order remains database first, verified readback second, Sites publication
third. Connected platforms remain a publishing-only requirement and cannot
block media upload or private Veroxa preparation. Copilot remains excluded;
fresh independent exact-head review is required.
<!-- MOMO_CHECKLIST_READINESS_ACTOR_RECONCILIATION_20260826_END -->

<!-- MOMO_SETUP_CHECKLIST_RETIREMENT_20260825_BEGIN -->
## Current restaurant workflow simplification

The obsolete 11-item setup checklist is being retired from the restaurant
workspace, Team workspace, and active Veroxa OS contract. Its rows and attached
decisions move to private, hash-verifiable audit storage; the public table,
grant/access path, writer, active confirmation records, readiness dependency,
and both user interfaces are removed. An empty permissionless compatibility
tombstone remains only so unrelated legacy function bodies stay stable; it
rejects every write and is not an active API surface.

The resulting flow is: the verified real owner confirms the complete current
restaurant profile, then connected-platform access and status become
available. Momo's owner has already confirmed all 18 current restaurant details
in production. Connected platforms are a publishing requirement only and do
not gate media upload, private processing, repair/conversion, content
preparation, or Team media work.

The candidate is rooted at current main
`2d355066c31797a84fa5861d2a71c28324978810` over the observed Sites v75 and
healthy 69-migration production baseline. It adds mirrored forward migration
`20260825225456_retire_restaurant_setup_checklist_v1.sql` and changes no Edge
source. Copilot remains excluded under the active quota instruction; exact-head
hosted gates, independent review, exact-tree merge, database-first deployment,
Sites publication, and live readback remain required before this is live.
<!-- MOMO_SETUP_CHECKLIST_RETIREMENT_20260825_END -->

<!-- MOMO_CLIENT_UPLOAD_AUTHORITY_REPAIR_20260825_BEGIN -->
## Current Client upload incident and repair

The live Momo Client request was rejected correctly because the signed-in
development-proxy account cannot attest that an image represents a current
restaurant offering. The user-facing defect was the retry-oriented generic
toast. The browser computed a local SHA-256, but no hash or upload session was
persisted and no Storage object, asset, rights record, or finalization was
created.

The source-only branch `fix/client-upload-authority-message-20260825` is rooted
at current main `fdff6e4a83a84b177af7747692003de13ddfd1cf`. It preserves a
dedicated non-retry message only after every other client-controlled request
predicate is valid, states that no image was saved, and directs the restaurant
to a verified owner account or Team Faraz owner verification. Malformed and
ambiguous requests keep the generic failure path.

The real-owner gate, Client attestation, fixed Instagram/Facebook/Google
Business scope, tenant/RLS/Storage controls, private evidence, and all
external-action locks remain unchanged. Do not retry or re-upload the selected
image. A real current-offering upload remains blocked until a separate genuine
restaurant-owner account completes the established verification workflow.

The observed release baseline is GitHub PR #217 main and Sites v74. Copilot
returned a quota-limit result on PR #218. Faraz explicitly activated the
independent exact-head review route until he says the quota is refurbished.
Exact-head workflows, that independent review, exact-tree merge, Sites
checkpoint, and custom-domain readback remain required. No database or Edge
change is part of this repair.
<!-- MOMO_CLIENT_UPLOAD_AUTHORITY_REPAIR_20260825_END -->

<!-- MOMO_READY_OUTCOME_REVIEW_20260824_BEGIN -->
## Current outcome

When media reaches Ready, Team reviews only what it needs to decide:

1. the untouched original;
2. every available Veroxa edited version in the saved revision lineage;
3. concise explanations of the finished image and SEO changes, including the
   exact Ready alt text, local search phrases, discovery hashtags, and the
   sanitized SEO-ready PNG filename used for approved download; and
4. the final Instagram, Facebook, and Google Business package showing how the
   validated SEO phrases were applied.

The processing path stays backend-only. The Team Ready card omits model,
prompt, assessment, tag/confidence, processing-stage, and audit-payload detail.
Backend byte identity, storage lineage, dimensions, decision history, and
external-action locks remain intact.

Original labels are derived from the saved MIME type, so JPEG, PNG, and WebP
uploads are represented accurately. The finished-edit summary distinguishes
faithful finishing, preserved original bytes, and the separately verified
private output without claiming that every possible adjustment occurred.

The PR #217 source is reconciled onto connected GitHub main at PR #216 merge
`30352470c4b6a2343d47c981138dc7f155122313`. The observed production baseline
at reconciliation start is Sites v73, Supabase migration 68, and content
lifecycle Edge v17. Exact-head gates, merge, the final Sites checkpoint, and
custom-domain readback remain required. The change needs no database or Edge
mutation, and all external-action locks remain closed.
<!-- MOMO_READY_OUTCOME_REVIEW_20260824_END -->
<!-- MOMO_RESTAURANT_MEDIA_REQUIREMENTS_REMOVAL_V1_20260825_BEGIN -->
## Current verdict

**MERGED AND PRODUCTION-RECONCILED — PR #215 is merged as
`9ec9bd5851883f7bdf4035276bffe74e38764947`; migration 68 is applied, content
lifecycle Edge v17 is exact, and the observed Sites v73 baseline contains the
media-requirements update.**

The restaurant now chooses the image it has, confirms ownership or permission,
and confirms that the image depicts a current offering. The UI exposes no JPEG,
file-size, pixel-dimension, or aspect-ratio specification. The original is
preserved before inspection. JPEG, PNG, and WebP can continue through the
verified path; another declared image format receives a durable Veroxa-owned
conversion exception without asking the restaurant to re-upload.

Rights, tenant, current-offering, byte-verification, exact-package, Team
decision, and external-action locks remain in force. Nothing in this candidate
connects an account, schedules, posts, publishes, messages, or performs a
provider write.

The media source, forward migration, changed Edge bundle, and Sites runtime
have connected evidence. Real-media proof and every provider, scheduling,
publishing, messaging, or other external action remain unauthorized.
<!-- MOMO_RESTAURANT_MEDIA_REQUIREMENTS_REMOVAL_V1_20260825_END -->

<!-- VEROXA_CODEBASE_POLISH_20260825_BEGIN -->
## 2026-08-25 — repository cleanup merged

The product milestone and authority remain unchanged. PR #216 merged as
`30352470c4b6a2343d47c981138dc7f155122313` and removes only verified retired
Replit/mockup/upload artifacts plus their unused root-workspace dependencies.

The maintenance change affected no Sites application source, Supabase schema or
Edge function, runtime setting, provider connection, external-action lock, or
restaurant workflow. All four workflows passed with zero review threads before
merge.
<!-- VEROXA_CODEBASE_POLISH_20260825_END -->

<!-- MOMO_VEROXA_READY_PREPARATION_V4_20260824_BEGIN -->
## Current verdict

**RECONSTRUCTED RELEASE CANDIDATE — the two requested Momo changes are bound
locally to exact GitHub main plus preserved source. Public GitHub publication,
exact-head gates, merge, migration 65, the updated media Edge bundle, Sites
publication, and connected readback remain required before they are live.**

The observed baseline is GitHub PR #212 merge
`b787cdaf50901b5f9fea4b8802f7b7da7d47ea08`, Sites v70, Supabase 64
migrations on an `ACTIVE_HEALTHY` Pro project, media lifecycle Edge v4, and
content lifecycle Edge v16.

Only the active real-owner restaurant confirms or corrects the complete current
restaurant profile. All fields apply atomically under a restaurant-scoped
transaction lock; the legacy single-field bypass is revoked. Team has no owner
confirmation UI, API, RPC, grant, or policy path.

After an owner-authorized JPEG upload, Veroxa automatically prepares the exact
image and package. Ready requires a separately generated 2048×2048 PNG whose
bytes, hash, storage identity, rendition lineage, and source asset are read back
and bound, plus grounded SEO, captions, hashtags, alt text, and Instagram,
Facebook, and Google Business variants. Failed enhancement cannot become Ready.

Team first acts when that exact package is Ready. Approval records only an
internal scheduling handoff. Rejection requires a typed reason, retains all
private evidence, and creates a new immutable Veroxa preparation revision that
must return as a new Ready package.

Approval does not choose a time, connect a provider, create an external
schedule, post, publish, message, or authorize any external write.

## Held release sequence

1. Reconstruct and verify the exact 51-path packet and all root/Sites mirrors.
2. Pass the complete local application and repository release-gate suite.
3. Commit the verified candidate locally and obtain Faraz's explicit approval
   for publication to the public GitHub repository.
4. Only after that approval, publish the exact branch and require exact-head
   repository gates and review before merge.
5. Database apply, Edge deployment, Sites publication, and live readback remain
   separate later production actions; none is authorized by reconstruction.
<!-- MOMO_VEROXA_READY_PREPARATION_V4_20260824_END -->

<!-- MOMO_OWNER_READY_WORKFLOW_V3_20260824_BEGIN -->
## Current verdict

**RELEASE CANDIDATE — the two new Momo authority changes are implemented
locally; exact-head gates, merge, Supabase migration 64, Sites publication, and
production readback remain required before they are live.**

The observed baseline is GitHub PR #211 merge
`06e41af2fa5ff19dbd0f8d677853bf7fabead844`, Sites v69, Supabase 63
migrations on an `ACTIVE_HEALTHY` Pro project, and content lifecycle Edge v16.
The candidate does not predict its merge commit or the next Sites version.

The active real-owner restaurant now reviews and confirms the complete current
business profile in one action. The database locks the full current field set,
requires exact subject snapshots, applies all fields or none, and rejects
partial or stale profiles. Team cannot approve or replace this owner truth.

After an owner-authorized upload, Veroxa's existing private pipeline verifies
the image, rights, restaurant association, owner truth, factual claims, SEO,
hashtags, alt text, and Instagram, Facebook, and Google Business variants. The
routine Ready package currently binds and displays the verified original. A
separate enhancement is represented only when its generated file is
byte-verified and explicitly bound; the UI no longer overclaims enhancement.

When the exact package reaches Ready, Team has two routine actions:

1. approve the exact current snapshot for Veroxa's internal scheduling
   handoff; or
2. reject the exact package with a required typed reason retained for Veroxa's
   next preparation.

Rejection preserves the private image, package, rights, and audit evidence.
Approval does not choose a time, connect Meta or Google, create an external
schedule, post, publish, or authorize any external write.

## Authorized release sequence

1. Finalize the exact candidate allowlist and source hashes.
2. Pass the full Sites suite, build, lint, SQL parse/mirror checks, and all
   repository release guards.
3. Push the exact branch to `farazmunirgohar-vxa/Veroxa`, open the PR, require
   the repository's exact-head gates, resolve any actionable findings without
   Copilot, and merge only the tested tree.
4. Apply the one forward-only mirrored migration, read back ledger 64 and v3
   grants/RLS/function behavior, then publish the exact Sites source.
5. Verify the live domains, new Sites version, Supabase state, and all external
   locks; record factual closeout evidence without predicting identifiers.

Copilot is out of credits and must not be invoked. Codex owns this authorized
implementation, review, release, and production-verification sequence.
<!-- MOMO_OWNER_READY_WORKFLOW_V3_20260824_END -->

This is the controlling written R3 authority. Read `CURRENT_STATE.json`, then
the immutable `VEROXA_LIVE_STATUS_CLOSEOUT_20260823.json`. Exact current
connected-platform evidence outranks this written snapshot.

<!-- CURRENT_AUTHORITY_COHERENCE_20260823_BEGIN -->
## Current verdict

**NOT READY — the integrated 257-file / 63-migration source tree still requires
connector publication, exact-head review, exact-tree merge, deployment
readback, and acceptance gates. No Momo or founder GO is claimed.**

GitHub main observed at this integrated packet's start is PR #208 merge
4e724606eb96cbf7b5ad338d8c23383a493dbca4. PR #208 is status/release-guard
source only. The local candidate imports the authority, portal, backend, nonce,
and Edge-mirror packets, but predicts no future merge SHA and proves no merge.

Sites v68 remains the exact 248-file PR #205 runtime and content lifecycle Edge
v15 remains active. PR #207 merged the reviewed VER-45 repair, but its 249-file
runtime and expected Edge v16 remain undeployed. Production therefore remains
older than current main.

The one authorized proof ended as a **consumed safe failure**. There is one v15
proof invocation, status 403. Synthetic Client authentication succeeded, the
temporary session was revoked, and no acceptance/output/external rows advanced,
but the intended immutable expired-session rejection was not reached or proven.
No fresh proof authorization exists.

PR #209 is a draft VER-46 source/test candidate. Its migration is unapplied,
its runtime is undeployed, and it remains non-authorizing. The integrated local
candidate incorporates later nonce semantics without changing, merging, or
authorizing remote PR #209.

## Connector-publication provenance

The identical integrated tree has two narrowly admissible source identities:

- the preserved **two-parent local integration** merge, whose exact parents are
  `fb6fa75d3f91074cbbcc93818ac3f36caf5e6086` and
  `f406925549bec58c69e12507fc4bb61dec0d2123`; and
- a **single-parent connector projection** whose sole parent must be canonical
  main `4e724606eb96cbf7b5ad338d8c23383a493dbca4`, whose diff must be exactly
  **66 changed paths**, and which permits no delete, rename, or type change.

The exact 66-path NUL-delimited list hashes to
`379b9dc462c476c2c0852bffaca70de9d20c0109b9470b8f676de40d5d76832e`.
The Git tree object identity is deliberately read from the exact attested commit
rather than embedded in its own source. The local and connector commits must
resolve to the same Git tree. The connector commit/ref/PR is **not yet remote**,
reviewed, merged, or deployed, and this local packet performed no GitHub
mutation.

GitHub may execute the connector head through a **synthetic PR merge**. This is
an execution-only third recognition route: its parents must be exact main plus
the exact connector review head; that review head must itself have exact main as
its sole parent; both trees must match; the event must be `pull_request`; the
base/head refs must be `main` and
`release/integrated-candidate-20260823`; and the same exact 66-path contract
must hold with no delete, rename, or type change. The attestation names the
tested synthetic commit and connector review head separately. Passing this
route proves neither a repository merge nor any production mutation.

## Integrated source evidence

- Sites source: 257 files, SHA-256
  40c25b9bb50abb3525c462743c41d10ee627bfe326f9f11ab03f3fc12f256660.
- Root/Sites migrations: exact 63-file mirrors, SHA-256
  16600fa4c2185299456ace94536640d25108d703f54d07f667ab23da0baaa96d,
  with migrations 61, 62, and 63 pending in that order over production 60.
- Root/Sites Edge functions: exact 10-file mirrors, SHA-256
  a85b28f3d3c2df022b18ebfdffd46241430355b45a6667645a5df6e1a3bcddb4.
- app/momo-readiness-tracker.json remains immutable subordinate v22 history;
  it is not current R3 authority and was not changed.

## Authorized post-green sequence

Database migration apply, the reviewed configured Edge lifecycle deployment,
and exact Sites publication are authorized only after the exact stable
candidate head has green CI, Sites Verify, Supabase Verify, and Veroxa Verify;
a founder-authorized independent reviewer isolated from implementation passes
the final delta; there are zero actionable unresolved threads; and the exact
reviewed tree is merged.

For the connector route, first read back the remote commit and require the exact
single main parent, exact attested Git tree, exact 66-path diff, and no forbidden
change class. Publishing that review commit is not a merge or a production
deployment.

Then, in a quiet window:

1. Read the migration-62 cross-actor alias mismatch count and require zero.
2. Apply migrations 61 → 62 → 63 and read back ledger 63, service-only RPC
   grants, RLS plus FORCE RLS, empty nonce tables, and dirty-Auth fail-closed
   predicates.
3. Deploy the exact reviewed configured Edge lifecycle bundles and read back
   versions, verify_jwt, bundle hashes, and all seven active-function health
   records.
4. Publish the exact 257-file Sites source; verify apex, www, worker errors,
   and exact source hashes; then record production parity.

The current password credential plus three sessions and three unrevoked refresh
tokens do not block the additive migrations; they must keep proof admission
closed. Auth cleanup and fresh proof execution remain unauthorized and require
separate authority.

Database changes are forward-only: do not run a destructive down migration.
Capture prior Edge versions/hashes and restore only a schema-compatible exact
bundle; otherwise repair forward while fail-closed. Sites v68 is the exact
prior checkpoint and may be restored only after compatibility with the applied
schema and active Edge bundles is confirmed. No proof or Auth cleanup is
authorized during rollback.

## Locked no-action boundary

This unreviewed local checkout authorizes no immediate mutation and proves no
merge, apply, deployment, publication, parity, Auth cleanup, or proof. The
post-green deployment authority above is conditional and does not include
provider calls, external writes, synthetic-session creation, Momo activation,
or media action.

IMG_4257 is terminal, immutable, read-only, non-Ready, and has zero retries.
ready_for_team_review is internal evidence, not approval, scheduling,
publication, provider authority, or founder GO. Publishing, provider writes,
review replies, messaging, website/listing/menu writes, advertising, external
scheduling, customer contact, account connection, pricing changes, and
repository-visibility changes remain fail-closed.

VER-45, VER-46, VER-43, and VER-39 remain incomplete. VER-26 synthetic
acceptance, VER-27 authenticated portals and Team decision, and founder-only
VER-28 remain incomplete.
<!-- CURRENT_AUTHORITY_COHERENCE_20260823_END -->
