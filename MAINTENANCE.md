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

## Preserve check evidence offline

Use Python 3.12 with no external packages. For each relevant GitHub Actions
artifact, save the original API metadata as `<run>-<artifact>.json` and download
the untouched archive as `<run>-<artifact>.zip`. A single pair per run can use
`<run>.json` and `<run>.zip`. Use a dedicated private input directory and keep
downloads outside this repository. Compare the artifact identity, digest and
commit to the authenticated GitHub record before capture. Include failed runs.

```sh
python -B scripts/test_retain_evidence.py -v
python -B scripts/retain_evidence.py capture ../downloads ../new-archive
```

Capture copies each pair to a new directory, reads it back, and prints a
SHA-256 digest. Store that pin separately with the release record. Never
derive the verification pin from the copy being verified. Copy the archive
to private durable storage before the earliest expiration in `records.json`.
Restore to a fresh directory, set `PIN` from the trusted record and run

```sh
python -B scripts/retain_evidence.py verify ../restored --pin "$PIN"
python -B scripts/retain_evidence.py history ../restored --pin "$PIN"
```

The utility checks local byte integrity and artifact identity for hosted
checks, release checkpoints, controller intents and auxiliary results. It
opens one bounded JSON payload per ZIP without extracting it. The limit is
256 pairs, 4 MiB each for metadata, ZIP and uncompressed payload. A failed
capture must be set aside and repeated into a new destination.

`verify` returns zero only for a matching inventory. `history` additionally
returns 2 when the current checkpoint or the operation from
[issue 222](https://github.com/farazmunirgohar-vxa/Veroxa/issues/222#issuecomment-5429130152)
is missing. Exit 1 indicates validation failure. The operation ID identifies
an intent, not a trusted archive digest. A result record cannot fill an intent
gap. The inventory cannot authenticate a sender, establish release continuity,
replace unavailable GitHub artifacts or satisfy any release gate. Keep the
existing controller and independent review mandatory.
