#!/usr/bin/env python3
"""Unit tests for backup-provision.py validation and config rendering.

No root, no PostgreSQL, no network: the privileged steps themselves are
exercised on a real installation; here the request allow-list (the
security boundary between the API user and the root helper) and the
generated pgBackRest configuration are proven.
"""
import importlib.util
import os
import sys

spec = importlib.util.spec_from_file_location(
    "backup_provision", os.path.join(os.path.dirname(__file__), "backup-provision.py"))
bp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bp)

failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)


def refused(req, msg):
    try:
        bp.validate_request(req)
        failures.append(msg)
    except ValueError:
        pass


base = {"action": "provision", "request_id": "req-12345678",
        "repos": {"1": "/mnt/backup/pgbackrest"}}
check(bp.validate_request(dict(base))["action"] == "provision", "posix repo accepted")
FP = "SHA256:" + "A" * 43
check(bp.validate_request({**base, "repos": {
    "1": "/mnt/a", "2": "sftp:backup@other.example:/srv/pg",
    "3": "s3:https://minio.example:9000/bucket-name"},
    "s3_access_key": "ak", "s3_secret_key": "sk",
    "sftp_host_fingerprints": {"2": FP}})["action"] == "provision",
    "sftp and s3 repos accepted with the sftp fingerprint")
# The fingerprint is mandatory per SFTP repository/host: no trust on
# first use, and one repository's fingerprint never covers another.
refused({**base, "repos": {"1": "sftp:backup@other.example:/srv/pg"}},
        "sftp without fingerprint refused")
refused({**base, "repos": {"1": "sftp:backup@a.example:/srv/pg",
                           "2": "sftp:backup@b.example:/srv/pg"},
         "sftp_host_fingerprints": {"1": FP}},
        "second sftp host without its own fingerprint refused")
refused({**base, "repos": {"1": "sftp:backup@other.example:/srv/pg"},
         "sftp_host_fingerprints": {"1": "not-a-fingerprint"}},
        "malformed fingerprint refused")
# A parent of a live/system directory is refused, as is a protected path
# from the screen request and a parent of one.
refused({**base, "repos": {"1": "/var/lib"}}, "parent of live data refused")
refused({**base, "repos": {"1": "/var"}}, "parent of system tree refused")
refused({**base, "repos": {"1": "/srv/files/repo"},
         "protected_paths": ["/srv/files"]}, "inside a protected live path refused")
refused({**base, "repos": {"1": "/srv"},
         "protected_paths": ["/srv/files"]}, "parent of a protected live path refused")
check(bp.validate_request({**base, "repos": {"1": "/mnt/backup/repo"},
      "protected_paths": ["/srv/files"]})["action"] == "provision",
      "repository beside live data accepted")
refused({**base, "protected_paths": ["relative/path"]}, "relative protected path refused")
check(bp.validate_request({"action": "purge", "request_id": "req-12345678"})["action"] == "purge",
      "purge accepted")
refused({**base, "repos": {"2": "/mnt/a"}}, "repository 1 is required")
refused({**base, "repos": {"1": "/mnt/../etc"}}, "traversal refused")
refused({**base, "repos": {"1": "/mnt/a; rm -rf /"}}, "shell metacharacters refused")
refused({**base, "repos": {"1": "relative/path"}}, "relative path refused")
refused({**base, "repos": {"1": "/etc/pgbackrest"}}, "system directory refused")
refused({**base, "repos": {"1": "/var/lib/postgresql/16/main"}}, "live data directory refused")
refused({**base, "repos": {"1": "/"}}, "root directory refused")
check(bp.unsafe_local_path("/mnt/backup/repo") is False, "backup disk accepted")
import base64 as _b64
_blob = _b64.b64encode(b"host-key-material").decode()
check(bp.ssh_fingerprint(f"other.example ssh-ed25519 {_blob}").startswith("SHA256:"),
      "host fingerprint computed")
check(bp.ssh_fingerprint("not a key") == "", "bad host key line refused")
refused({**base, "repos": {"1": "s3:https://h.example/bucket"}},
        "s3 without screen keys refused")
refused({**base, "command": "id"}, "unknown fields refused")
refused({"action": "shell", "request_id": "req-12345678"}, "unknown action refused")
refused({"action": "backup", "request_id": "req-12345678", "modes": ["full;id"]},
        "backup mode injection refused")
check(bp.validate_request({"action": "backup", "request_id": "req-12345678",
                           "modes": ["full", "weekly"]})["modes"] == ["full", "weekly"],
      "backup modes accepted")
check(bp.validate_request({"action": "check", "request_id": "req-12345678"})["action"] == "check",
      "check accepted")
check(bp.validate_request({"action": "disable", "request_id": "req-12345678"})["action"] == "disable",
      "disable accepted")

cfg = bp.render_config({"1": "/mnt/a", "2": "sftp:backup@other.example:/srv/pg",
                        "3": "s3:https://minio.example:9000/bucket-name"}, "sham", 5433)
for needle in ("[global]", "repo1-type=posix", "repo1-path=/mnt/a",
               "repo1-retention-full=14", "repo2-type=sftp",
               "repo2-sftp-host=other.example", "repo2-sftp-host-user=backup",
               "repo3-type=s3", "repo3-s3-endpoint=minio.example:9000",
               "repo3-s3-bucket=bucket-name", "repo3-retention-full=8",
               "repo1-cipher-type=aes-256-cbc", "[sham]", "pg1-port=5433"):
    check(needle in cfg, f"config carries {needle}")
check("cipher-pass" not in cfg and "s3-key" not in cfg, "config carries no secret")
check(bp.redact("repo1-cipher-pass=abc123 repo1-s3-key-secret=xyz") ==
      "repo1-cipher-pass=******** repo1-s3-key-secret=********", "secrets redacted")

if failures:
    print("\n".join(f"FAIL: {f}" for f in failures))
    sys.exit(1)
print("backup-provision: all checks passed")
