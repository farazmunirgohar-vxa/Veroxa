"""Capture and verify Veroxa Actions archives offline. No release authority."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import stat
import sys
import zipfile
import zlib

ROOT = Path(__file__).resolve().parents[1]
REPO = "farazmunirgohar-vxa/Veroxa"
REPO_ID = 1247232053
# Issue #222, comment 5429130152 identifies the operation, not its ZIP digest.
OPERATION = "d71497fa6b8a4b5e2638b928b392251bac22e2f1bf2f454f96050bf4a3fc19d0"
INTENT_NAME = f"veroxa-controller-operation-v1-{OPERATION}-32997308635-1"
WORKFLOWS = {"Sites Verify": "sites-verify", "Supabase Verify": "supabase-verify",
             "Veroxa Verify": "veroxa-verify"}
MAX = 4 * 1024 * 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def unique(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs), "duplicate JSON property")
    return obj


def parse(data):
    value = json.loads(data.decode("utf-8"), object_pairs_hook=unique)
    require(isinstance(value, dict), "expected a JSON object")
    return value


def read(path):
    require(path.is_file() and not path.is_symlink(), f"expected regular file {path.name}")
    with path.open("rb") as stream:
        data = stream.read(MAX + 1)
    require(0 < len(data) <= MAX, f"invalid size for {path.name}")
    return data


def positive(value):
    require(type(value) is int and value > 0, "expected positive integer")
    return value


def commit(value):
    require(isinstance(value, str) and re.fullmatch("[0-9a-f]{40}", value), "invalid Git ID")
    return value


def payload(raw):
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        members = archive.infolist()
        require(len(members) == 1, "expected one JSON member")
        member = members[0]
        require(member.file_size <= MAX and member.compress_type in (
            zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED), "unsupported ZIP payload")
        require(stat.S_IFMT(member.external_attr >> 16) in (0, stat.S_IFREG),
                "non-file ZIP member")
        # No extraction. Reading to EOF also checks the member CRC.
        return member.orig_filename, parse(archive.read(member))


def inspect(metadata, raw, stem):
    meta = parse(metadata)
    run = meta["workflow_run"]
    rid, aid = positive(run["id"]), positive(meta["id"])
    require(stem in (str(rid), f"{rid}-{aid}"), "filename does not match run or artifact")
    require(run["repository_id"] == run["head_repository_id"] == REPO_ID and
            meta["url"] == f"https://api.github.com/repos/{REPO}/actions/artifacts/{aid}",
            "wrong repository or artifact")
    require(positive(meta["size_in_bytes"]) == len(raw) and
            meta["digest"] == "sha256:" + sha(raw), "ZIP size or digest mismatch")
    head = commit(run["head_sha"])
    filename, body = payload(raw)
    kind = body["recordKind"]
    attempt = positive(int(meta["name"].split("-")[-1]))
    identity = body
    require(positive(body["schemaVersion"]) in ((1, 2, 3) if kind == "veroxa_release_checkpoint" else (1,)),
            "unsupported schema")
    if kind == "veroxa_hosted_check_attestation":
        slug = WORKFLOWS[body["workflowName"]]
        path = f".github/workflows/{slug}.yml"
        number = positive(body["pullRequestNumber"])
        require(filename == "veroxa-hosted-check-attestation.json" and
                body["workflowPath"] == path and body["eventName"] == "pull_request" and
                body["workflowRef"] == f"{REPO}/{path}@refs/pull/{number}/merge" and
                body["candidateHead"] == head and body["integrationParentsVerified"] is True and
                body["cleanCheckout"] is True and body["candidateTree"] == body["integrationTree"],
                "hosted check identity mismatch")
        for key in ("candidateTree", "baseCommit", "baseTree", "integrationCommit"):
            commit(body[key])
        prefix = f"veroxa-hosted-check-attestation-v1-{slug}-{head}"
    elif kind == "veroxa_release_checkpoint":
        identity = body["admission"]
        require(filename == "veroxa-release-checkpoint.json" and
                identity["recordKind"] == "veroxa_release_checkpoint_admission" and
                identity["workflowHead"] == head and identity["workflowPath"] == ".github/workflows/ci.yml",
                "checkpoint identity mismatch")
        prefix = f"veroxa-release-checkpoint-v1-{body['releaseId']}-{head}"
    elif kind in ("veroxa_controller_operation_intent", "veroxa_controller_operation_result"):
        op = body["operationId"]
        require(re.fullmatch("[a-f0-9]{64}", op), "invalid operation ID")
        if kind.endswith("_intent"):
            require(filename == "veroxa-controller-operation-intent.json" and
                    body["workflowSha"] == head and body["actorLogin"] == REPO.split("/")[0] and
                    body["actorId"] == 287048686, "intent identity mismatch")
            prefix = f"veroxa-controller-operation-v1-{op}"
        else:
            # The result schema omits run and attempt. Retain it as auxiliary evidence only.
            require(filename == "veroxa-controller-operation-result.json", "invalid result filename")
            prefix = f"veroxa-controller-result-v1-{op}"
            identity = None
    else:
        raise ValueError("unsupported evidence kind")
    if identity is not None:
        require(positive(identity["runId"]) == rid and positive(identity["runAttempt"]) == attempt,
                "wrong run or attempt")
        if kind != "veroxa_controller_operation_intent":
            require(identity["repository"] == REPO, "wrong payload repository")
    require(meta["name"] == f"{prefix}-{rid}-{attempt}", "artifact name mismatch")
    return {"file": stem, "artifact": aid, "name": meta["name"], "head": head, "run": rid,
            "attempt": attempt, "expires_at": meta["expires_at"],
            "metadata_sha256": sha(metadata), "archive_sha256": meta["digest"]}


def inventory(folder):
    require(folder.is_dir() and not folder.is_symlink(), "expected a source directory")
    entries = sorted(folder.iterdir())
    require(0 < len(entries) <= 512 and all(re.fullmatch(
        r"[1-9][0-9]*(?:-[1-9][0-9]*)?\.(?:json|zip)", p.name) for p in entries),
        "expected only run or run-artifact JSON/ZIP pairs")
    stems = sorted({p.stem for p in entries})
    require(len(entries) == 2 * len(stems), "unpaired metadata or archive")
    rows = [inspect(read(folder / (s + ".json")), read(folder / (s + ".zip")), s) for s in stems]
    for key in ("artifact", "name"):
        require(len({row[key] for row in rows}) == len(rows), f"duplicate {key}")
    return json.dumps(rows, sort_keys=True, indent=2).encode() + b"\n"


def verify(folder, pin):
    require(not folder.is_symlink() and {p.name for p in folder.iterdir()} == {"originals", "records.json"},
            "archive contents changed")
    manifest = read(folder / "records.json")
    require(sha(manifest) == pin, "manifest does not match independent pin")
    require(manifest == inventory(folder / "originals"), "changed metadata or archive list")
    return json.loads(manifest)


def capture(source, target):
    require(not target.resolve().is_relative_to(ROOT), "archive must be outside repository")
    require(not target.resolve().is_relative_to(source.resolve()), "archive cannot be inside source")
    manifest = inventory(source)
    target.mkdir(mode=0o700, exist_ok=False)
    originals = target / "originals"
    originals.mkdir(mode=0o700)
    for entry in json.loads(manifest):
        for ext in (".json", ".zip"):
            name = entry["file"] + ext
            with (originals / name).open("xb") as out:
                out.write(read(source / name))
    with (target / "records.json").open("xb") as out:
        out.write(manifest)
    pin = sha(manifest)
    verify(target, pin)
    return pin


def gaps(rows):
    contract = parse(read(ROOT / "artifacts/veroxa/docs/release/CURRENT_RELEASE.json"))
    watermark = contract["mutableStateAuthority"]["durableCheckpointHighWater"]
    missing = []
    if not any(r["artifact"] == watermark["artifactId"] and r["name"] == watermark["artifactName"]
               and r["archive_sha256"] == watermark["artifactDigest"] for r in rows):
        missing.append(f"checkpoint run {watermark['runId']} artifact {watermark['artifactId']}")
    if not any(r["name"] == INTENT_NAME for r in rows):
        missing.append("controller intent run 32997308635 attempt 1")
    return missing


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    save = commands.add_parser("capture")
    save.add_argument("source", type=Path)
    save.add_argument("archive", type=Path)
    for action in ("verify", "history"):
        cmd = commands.add_parser(action)
        cmd.add_argument("archive", type=Path)
        cmd.add_argument("--pin", required=True)
    args = parser.parse_args()
    if args.command == "capture":
        print(capture(args.source, args.archive))
        return 0
    rows = verify(args.archive, args.pin)
    print(f"Verified {len(rows)} retained pairs. Release authority unchanged.")
    missing = gaps(rows)
    if missing:
        print("BLOCKED. Missing " + ", ".join(missing))
    else:
        print("Historical files located. Controller verification still required.")
    return 2 if missing and args.command == "history" else 0


if __name__ == "__main__":
    os.umask(0o077)
    try:
        sys.exit(main())
    except (OSError, ValueError, TypeError, KeyError, RecursionError, zipfile.BadZipFile,
            RuntimeError, zlib.error) as exc:
        print(f"Retention failed: {exc}", file=sys.stderr)
        sys.exit(1)
