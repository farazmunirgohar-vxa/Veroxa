# Veroxa OS Cleanup and Polish Status

Status: candidate repository-maintenance record; not merged or deployed.

## 2026-08-25 cleanup candidate

Branch: `fix/veroxa-codebase-polish-20260825`

Base: GitHub `main` at
`2e19d640d81192f11fbf2bf0e82b4b06ea0dcd41` (PR #214 merge).

Verified implementation commit:
`4107e259b8df45a1c73db5fc940f4036b02f5dc7`.

This maintenance pass removes only source that is demonstrably retired and
unreferenced:

- root Replit configuration and the obsolete Replit status/hygiene notes;
- the generated `artifacts/mockup-sandbox` package and its root-workspace
  dependency graph;
- the API server's retired Replit preview descriptor; and
- four unreferenced legacy screenshots/build archives under `attached_assets`.

The root pnpm catalog and lockfile now contain only dependencies used by active
workspace packages. `check-retired-source-removed` also rejects the retired
paths, workspace markers, and lockfile dependencies if they return.

## Preserved boundaries

- `artifacts/veroxa-sites` remains the sole deployable application source.
- Active `artifacts/api-server`, `lib`, `scripts`, Supabase source, migrations,
  and operating evidence remain intact.
- `vercel.json` remains as the exact inert shutdown sentinel until the retired
  Git integration is independently verified as disconnected.
- `supabase/archive/legacy_unapplied_migrations` remains deliberate historical
  evidence and is not an active migration source.
- No Sites, Supabase, provider, scheduling, publishing, messaging, or other
  production action is part of this branch.

## Verification and release state

The frozen root install, lockfile supply-chain policy, root build/typechecks,
`preverify:veroxa`, `verify:veroxa`, and the strengthened retired-source check
pass locally on the implementation commit above. Its exact-SHA CI source
attestation also generates successfully. This evidence-only continuity update
changes no executable source. The branch still requires exact-head hosted
workflows and review before merge. A GitHub push or pull request does not deploy
it. The current product authority and all external-action locks remain
unchanged.
