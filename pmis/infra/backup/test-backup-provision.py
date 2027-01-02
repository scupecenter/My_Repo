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


# --- Atomic secrets/config commit, SFTP key pair, env scrub, disable ---
import pwd as _pwd
import subprocess as _sp
import tempfile as _tf
import types as _types

_me = _pwd.getpwuid(os.getuid()).pw_name
with _tf.TemporaryDirectory() as _dir:
    _fsyncs = []
    _real_fsync = os.fsync
    os.fsync = lambda fd: (_fsyncs.append(fd), _real_fsync(fd))[1]
    try:
        bp.atomic_write(os.path.join(_dir, "secret.conf"), "[global]\nk=v\n",
                        0o640, _me, _me)
    finally:
        os.fsync = _real_fsync
    check(open(os.path.join(_dir, "secret.conf")).read() == "[global]\nk=v\n",
          "atomic_write lands the complete content")
    check(len(_fsyncs) >= 2, "atomic_write fsyncs the file and its directory")
    check(os.listdir(_dir) == ["secret.conf"], "atomic_write leaves no temp file")

    # commit_files: the whole set lands, or the previous set is restored.
    _a = os.path.join(_dir, "a.conf")
    _b = os.path.join(_dir, "b.conf")
    bp.commit_files([(_a, "a1\n", 0o640, _me, _me), (_b, "b1\n", 0o640, _me, _me)])
    check(open(_a).read() == "a1\n" and open(_b).read() == "b1\n",
          "commit_files lands the whole set")
    _real_replace = os.replace
    _calls = {"n": 0}
    def _failing_replace(src, dst):
        _calls["n"] += 1
        if _calls["n"] == 2:
            raise OSError("rename failed")
        return _real_replace(src, dst)
    os.replace = _failing_replace
    try:
        bp.commit_files([(_a, "a2\n", 0o640, _me, _me),
                         (_b, "b2\n", 0o640, _me, _me)])
        check(False, "commit_files must raise when a rename fails")
    except OSError:
        pass
    finally:
        os.replace = _real_replace
    check(open(_a).read() == "a1\n" and open(_b).read() == "b1\n",
          "commit_files rolls the set back on failure")
    check(sorted(os.listdir(_dir)) == ["a.conf", "b.conf", "secret.conf"],
          "commit_files leaves no temp files")

    # SFTP key pair: generated via temp, validated, corrupt key renewed.
    def _run(argv, timeout=30):
        done = _sp.run(argv, capture_output=True, text=True, timeout=timeout)
        return done.returncode, done.stdout + done.stderr
    _key = os.path.join(_dir, "id_ed25519")
    _pub = bp.ensure_key_pair(_run, _key, "test-backup", _me)
    check(_pub.startswith("ssh-ed25519 "), "key pair generated and validated")
    with open(_key + ".pub", "w") as _fh:
        _fh.write("ssh-ed25519 AAAA corrupt\n")
    check(bp.ensure_key_pair(_run, _key, "test-backup", _me) == _pub,
          "corrupt public half is re-derived from the private key")
    with open(_key, "w") as _fh:
        _fh.write("not a key\n")
    _renewed = bp.ensure_key_pair(_run, _key, "test-backup", _me)
    check(_renewed != _pub and _renewed.startswith("ssh-ed25519 "),
          "corrupt private key is regenerated, never trusted")
    check(not [n for n in os.listdir(_dir) if ".new-" in n],
          "key generation leaves no temp files")

# Helper.run inherits nothing from the environment.
_args = _types.SimpleNamespace(stanza="x", db_port=5432, db_name="x",
                               lib_dir="/tmp", check_state="/tmp/x.state")
_helper = bp.Helper(_args)
_seen = {}
_real_run = bp.subprocess.run
os.environ["PGHOST"] = "evil.example"
os.environ["LD_PRELOAD"] = "/tmp/evil.so"
def _capture(cmd, **kw):
    _seen.update(kw)
    return _types.SimpleNamespace(returncode=0, stdout="", stderr="")
bp.subprocess.run = _capture
try:
    _helper.run(["pgbackrest", "info"], as_postgres=True)
finally:
    bp.subprocess.run = _real_run
    os.environ.pop("PGHOST", None)
    os.environ.pop("LD_PRELOAD", None)
check("PGHOST" not in _seen["env"] and "LD_PRELOAD" not in _seen["env"],
      "helper tools inherit no PG*/LD_* environment")
check(_seen["env"]["PATH"].startswith("/usr/local/sbin:"),
      "helper tools run with the fixed PATH")
check(_seen["stdin"] is bp.subprocess.DEVNULL, "helper tools get no stdin")

# disable is idempotent: no restart when archiving is already off, a
# restart (and verification) when it is on.
_restarts = []
_helper.run = lambda argv, as_postgres=False, timeout=3600: (
    _restarts.append(argv), (0, ""))[1]
_helper.psql = lambda sql: (0, "off|f\n" if "current_setting" in sql else "")
_out = _helper.disable({})
check(_out == {"provisioned": False, "disable_required": False}
      and not _restarts, "disable with archiving off never restarts PostgreSQL")
_answers = iter(["on|f\n", "off\n"])
_helper.psql = lambda sql: (0, next(_answers) if "current_setting" in sql else "")
_helper.disable({})
check(any("restart" in " ".join(a) for a in _restarts),
      "disable with archiving on restarts PostgreSQL once")

if failures:
    print("\n".join(f"FAIL: {f}" for f in failures))
    sys.exit(1)
print("backup-provision: all checks passed")
