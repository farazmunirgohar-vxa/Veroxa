# Veroxa 1.1 maintenance

For a quick local check, run this from the repository root with Node 24.

```sh
node scripts/check-local-maintenance.mjs
```

No package install, credentials, database or GitHub connection is required.
The command runs existing checks for the web target, API access controls,
tenant policy source, AI handler authorization and owner confirmation. It also
tests request and response size limits with in-memory streams. A missing check
or a failed test returns a nonzero exit code. Static checks cannot prove live
database permissions or platform configuration.

## Release evidence

Run the full build and required release checks separately. Only the existing
release controller may approve a release transition. A local pass creates no
checkpoint and cannot clear a missing historical artifact.

The CI and release-controller workflows currently request 90 days of artifact
retention. Before that window closes, retain the original release checkpoints,
operation records and attestations in a private, access-controlled archive.
Record the commit, run and attempt, artifact ID and original digest. Test a
restore against those digests and keep the records for the supported release
lifetime. A repository mirror alone omits hosted artifacts and discussions.

If evidence is unavailable, keep releases blocked, record the gap and recover
the verified originals. If recovery is impossible, a new baseline needs a
separate review and authorization. Never represent a rerun as the original.

## Rollback

Revert only the change adding this guide and the local check. No workflow,
release record, migration, dependency or deployed application needs rollback.
