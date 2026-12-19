"""Offline tests with fictional, temporary GitHub records only."""
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

import retain_evidence as tool


class Retention(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / "input"
        self.source.mkdir()
        self.dest = self.root / "copy"
        self.head = "a" * 40
        self.body = dict(
            recordKind="veroxa_hosted_check_attestation", schemaVersion=1,
            workflowName="Sites Verify", workflowPath=".github/workflows/sites-verify.yml",
            workflowRef=f"{tool.REPO}/.github/workflows/sites-verify.yml@refs/pull/42/merge",
            pullRequestNumber=42, runId=51, runAttempt=1, eventName="pull_request",
            repository=tool.REPO, candidateHead=self.head, candidateTree="b" * 40,
            baseCommit="c" * 40, baseTree="d" * 40, integrationCommit="e" * 40,
            integrationTree="b" * 40, cleanCheckout=True, integrationParentsVerified=True,
        )
        self.name = f"veroxa-hosted-check-attestation-v1-sites-verify-{self.head}-51-1"
        self.member = "veroxa-hosted-check-attestation.json"

    def pair(self, extra=False, bad_repo=False):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as arc:
            arc.writestr(self.member, json.dumps(self.body))
            if extra:
                arc.writestr("other.json", "{}")
        data = buf.getvalue()
        meta = dict(id=87, name=self.name, size_in_bytes=len(data),
                    url=f"https://api.github.com/repos/{tool.REPO}/actions/artifacts/87",
                    digest="sha256:" + tool.sha(data), expires_at="2026-10-01T00:00:00Z",
                    workflow_run=dict(id=51, repository_id=tool.REPO_ID, head_sha=self.head,
                                      head_repository_id=1 if bad_repo else tool.REPO_ID))
        (self.source / "51.zip").write_bytes(data)
        (self.source / "51.json").write_text(json.dumps(meta))

    def test_original_bytes_restore_and_preserve_history_block(self):
        self.pair()
        pin = tool.capture(self.source, self.dest)
        rows = tool.verify(self.dest, pin)
        self.assertEqual(len(tool.gaps(rows)), 2)
        for f in self.source.iterdir():
            self.assertEqual(f.read_bytes(), (self.dest / "originals" / f.name).read_bytes())
        for action, expected in (("verify", 0), ("history", 2)):
            result = subprocess.run([sys.executable, "-B", tool.__file__, action, self.dest,
                                     "--pin", pin], capture_output=True, text=True)
            self.assertEqual(result.returncode, expected)
            self.assertIn("BLOCKED", result.stdout)

    def test_source_is_never_overwritten(self):
        self.pair()
        self.dest.mkdir()
        with self.assertRaises(FileExistsError):
            tool.capture(self.source, self.dest)
        with self.assertRaises(ValueError):
            tool.capture(self.source, self.source / "nested")

    def test_changed_metadata_or_wrong_pin(self):
        self.pair()
        pin = tool.capture(self.source, self.dest)
        with self.assertRaises(ValueError):
            tool.verify(self.dest, "0" * 64)
        meta = self.dest / "originals/51.json"
        meta.write_bytes(meta.read_bytes() + b" ")
        with self.assertRaises(ValueError):
            tool.verify(self.dest, pin)

    def test_archive_mutation(self):
        self.pair()
        pin = tool.capture(self.source, self.dest)
        path = self.dest / "originals/51.zip"
        path.write_bytes(path.read_bytes()[:-1] + b"X")
        with self.assertRaises(ValueError):
            tool.verify(self.dest, pin)

    def test_bad_members_and_unpaired_input(self):
        self.pair(extra=True)
        with self.assertRaises(ValueError):
            tool.inventory(self.source)
        self.member = "../veroxa-hosted-check-attestation.json"
        self.pair()
        with self.assertRaises(ValueError):
            tool.inventory(self.source)
        (self.source / "51.zip").unlink()
        with self.assertRaises(ValueError):
            tool.inventory(self.source)

    def test_duplicate_artifact(self):
        self.pair()
        for f in list(self.source.iterdir()):
            (self.source / ("51-87" + f.suffix)).write_bytes(f.read_bytes())
        with self.assertRaises(ValueError):
            tool.inventory(self.source)

    def test_wrong_identity_even_with_updated_zip_digest(self):
        self.pair(bad_repo=True)
        with self.assertRaises(ValueError):
            tool.inventory(self.source)
        for field, bad in [("candidateHead", "f" * 40), ("runAttempt", 3), ("runId", 52),
                           ("integrationTree", "1" * 40), ("cleanCheckout", False)]:
            original = self.body[field]
            self.body[field] = bad
            self.pair()
            with self.assertRaises(ValueError, msg=field):
                tool.inventory(self.source)
            self.body[field] = original

    def test_future_checkpoint_cannot_replace_pinned_floor(self):
        self.name = f"veroxa-release-checkpoint-v1-fixture-{self.head}-51-1"
        self.member = "veroxa-release-checkpoint.json"
        self.body = dict(recordKind="veroxa_release_checkpoint", schemaVersion=3, releaseId="fixture",
                         admission=dict(recordKind="veroxa_release_checkpoint_admission",
                                        repository=tool.REPO, runId=51, runAttempt=1,
                                        workflowPath=".github/workflows/ci.yml", workflowHead=self.head))
        self.pair()
        self.assertEqual(len(tool.gaps(json.loads(tool.inventory(self.source)))), 2)

    def test_other_operation_and_result_leave_gap_open(self):
        for label in ("intent", "result"):
            kind = "operation" if label == "intent" else "result"
            self.name = f"veroxa-controller-{kind}-v1-{'d' * 64}-51-1"
            self.member = f"veroxa-controller-operation-{label}.json"
            self.body = dict(recordKind="veroxa_controller_operation_" + label,
                             schemaVersion=1, operationId="d" * 64, runId=51, runAttempt=1,
                             actorLogin=tool.REPO.split("/")[0], actorId=287048686,
                             workflowSha=self.head)
            self.pair()
            self.assertEqual(len(tool.gaps(json.loads(tool.inventory(self.source)))), 2)


if __name__ == "__main__":
    unittest.main()
