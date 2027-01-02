#!/usr/bin/env python3
"""Screen-driven pgBackRest provisioning helper (Settings > Backup).

The main installer places this file, root-owned, beside a systemd path unit
that watches one request file. It is never run by hand and takes no
configuration from the shell: the API writes a single JSON request (the
values an admin entered and enabled on the Backup screen), this helper
validates it against a strict allow-list, performs the privileged server
linking pgBackRest needs (repository configuration and cipher keys,
WAL archiving through ALTER SYSTEM, a PostgreSQL restart only when
archive_mode/wal_level must change, stanza creation and check), and
writes one JSON result the API reads back. Backup and late-check runs
are requested the same way by the one API scheduler, so there is no
timer, no second scheduler and no manual activation door.

Secrets: repository cipher keys are generated here once, kept in
conf.d/secret.conf (root:postgres 640) and never returned. An S3 key
pair entered on the screen travels inside the request file (mode 600,
owned by the service user, deleted here after reading) into that same
secret file; it is never logged and never appears in the result.
"""
import argparse
import base64
import fcntl
import hashlib
import json
import os
import pwd
import re
import secrets
import shutil
import subprocess
import sys
import time

POSIX_RE = re.compile(r"^/[A-Za-z0-9._/-]+$")
SFTP_RE = re.compile(r"^sftp:([A-Za-z0-9._-]+)@([A-Za-z0-9.-]+):(/[A-Za-z0-9._/-]+)$")
S3_RE = re.compile(r"^s3:(https?://[A-Za-z0-9.-]+(?::[0-9]+)?)/([a-z0-9][a-z0-9.-]{2,62})$")
RETENTION = {"1": 14, "2": 14, "3": 8, "4": 12}
ACTIONS = {"provision", "backup", "check", "disable", "purge"}
FINGERPRINT_RE = re.compile(r"^SHA256:[A-Za-z0-9+/=]{20,80}$")
UNSAFE_REPO_ROOTS = ("/etc", "/usr", "/bin", "/sbin", "/lib", "/lib64", "/boot",
                     "/dev", "/proc", "/sys", "/run", "/root",
                     "/var/lib/postgresql", "/etc/pgbackrest")


def unsafe_local_path(spec, protected=()):
    """A repository is never a system or live directory, and never a parent
    of one: provisioning changes the ownership of the repository directory
    to postgres, which must not reach live data in either direction."""
    path = os.path.normpath(spec)
    if path == "/":
        return True
    for root in list(UNSAFE_REPO_ROOTS) + [os.path.normpath(p) for p in protected]:
        if path == root or path.startswith(root + "/") or root.startswith(path + "/"):
            return True
    return False


def canonical_local_path(spec):
    """Symlinks of the existing part resolved: a link into a live directory
    cannot hide the real target from the checks above."""
    existing = os.path.normpath(spec)
    rest = []
    while not os.path.lexists(existing):
        parent = os.path.dirname(existing)
        if parent == existing:
            break
        rest.append(os.path.basename(existing))
        existing = parent
    real = os.path.realpath(existing)
    return os.path.join(real, *reversed(rest)) if rest else real


def ssh_fingerprint(line):
    parts = line.strip().split()
    if len(parts) < 3:
        return ""
    try:
        blob = base64.b64decode(parts[2])
    except Exception:
        return ""
    digest = base64.b64encode(hashlib.sha256(blob).digest()).decode()
    return "SHA256:" + digest.rstrip("=")


def valid_spec(spec):
    return bool(spec) and ".." not in spec and (
        POSIX_RE.match(spec) or SFTP_RE.match(spec) or S3_RE.match(spec))


def validate_request(req):
    """Strict allow-list: anything else is refused, never interpreted."""
    if not isinstance(req, dict):
        raise ValueError("request is not an object")
    action = req.get("action")
    if action not in ACTIONS:
        raise ValueError("unknown action")
    allowed = {"action", "request_id"}
    if action == "provision":
        allowed |= {"repos", "s3_access_key", "s3_secret_key",
                    "sftp_host_fingerprints", "protected_paths"}
        repos = req.get("repos")
        if not isinstance(repos, dict) or not repos or set(repos) - set(RETENTION):
            raise ValueError("repos must name repositories 1-4")
        if "1" not in repos:
            raise ValueError("repository 1 is required")
        protected = req.get("protected_paths", [])
        if (not isinstance(protected, list) or len(protected) > 16
                or any(not isinstance(p, str) or not POSIX_RE.match(p) or ".." in p
                       for p in protected)):
            raise ValueError("invalid protected paths")
        for spec in repos.values():
            if not isinstance(spec, str) or not valid_spec(spec):
                raise ValueError("invalid repository specification")
            if POSIX_RE.match(spec) and (
                    unsafe_local_path(spec, protected)
                    or unsafe_local_path(canonical_local_path(spec), protected)):
                raise ValueError("a repository cannot be a system or live directory, or a parent of one")
        for key in ("s3_access_key", "s3_secret_key"):
            value = req.get(key, "")
            if not isinstance(value, str) or re.search(r"[\s\x00-\x1f]", value):
                raise ValueError("invalid S3 key")
        if any(S3_RE.match(s) for s in repos.values()) and not (
                req.get("s3_access_key") and req.get("s3_secret_key")):
            raise ValueError("an S3 repository needs its access and secret keys from the screen")
        fingerprints = req.get("sftp_host_fingerprints", {})
        if not isinstance(fingerprints, dict) or set(fingerprints) - set(RETENTION):
            raise ValueError("invalid SFTP host fingerprints")
        for number, spec in repos.items():
            if SFTP_RE.match(spec):
                # Mandatory, per repository/host: no trust on first use.
                if not FINGERPRINT_RE.fullmatch(str(fingerprints.get(number, ""))):
                    raise ValueError(
                        f"repository {number} is SFTP: its own host key fingerprint is required")
            elif number in fingerprints and not FINGERPRINT_RE.fullmatch(
                    str(fingerprints[number])):
                raise ValueError("invalid SFTP host fingerprint")
    if action == "backup":
        allowed |= {"modes"}
        modes = req.get("modes")
        if not isinstance(modes, list) or not modes or set(modes) - {"full", "weekly", "monthly"}:
            raise ValueError("invalid backup modes")
    if set(req) - allowed:
        raise ValueError("unknown request fields")
    if not re.fullmatch(r"[A-Za-z0-9-]{8,64}", str(req.get("request_id", ""))):
        raise ValueError("invalid request id")
    return req


def repo_lines(number, spec):
    """pgbackrest.conf lines for one repository (no secret here)."""
    lines = []
    sftp = SFTP_RE.match(spec)
    s3 = S3_RE.match(spec)
    if sftp:
        lines += [f"repo{number}-type=sftp",
                  f"repo{number}-sftp-host={sftp.group(2)}",
                  f"repo{number}-sftp-host-user={sftp.group(1)}",
                  f"repo{number}-path={sftp.group(3)}",
                  f"repo{number}-sftp-private-key-file=/var/lib/postgresql/.ssh/pgbackrest_repo{number}"]
    elif s3:
        endpoint = re.sub(r"^https?://", "", s3.group(1))
        lines += [f"repo{number}-type=s3",
                  f"repo{number}-s3-endpoint={endpoint}",
                  f"repo{number}-s3-bucket={s3.group(2)}",
                  f"repo{number}-s3-region=us-east-1",
                  f"repo{number}-s3-uri-style=path",
                  f"repo{number}-path=/pgbackrest"]
    else:
        lines += [f"repo{number}-type=posix", f"repo{number}-path={spec}"]
    lines += [f"repo{number}-retention-full-type=count",
              f"repo{number}-retention-full={RETENTION[number]}",
              f"repo{number}-cipher-type=aes-256-cbc"]
    return lines


def render_config(repos, stanza, db_port):
    out = ["# Generated from Settings > Backup. Do not edit by hand: the next",
           "# screen save regenerates this file. Keys live in conf.d/secret.conf.",
           "[global]", "log-path=/var/log/pgbackrest", "process-max=2"]
    for number in sorted(repos):
        out += repo_lines(number, repos[number])
    out += ["", f"[{stanza}]", "pg1-path=/var/lib/postgresql/16/main",
            f"pg1-port={db_port}", ""]
    return "\n".join(out)


def redact(text):
    return re.sub(r"((?:cipher-pass|s3-key|s3-key-secret)=)\S+", r"\1********", text or "")


def fsync_dir(path):
    fd = os.open(path, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _stage_file(path, content, mode, owner, group):
    """Write content to a unique temp file beside path, fsynced, with the
    final owner/mode. Returns the temp path; nothing is visible at path
    until the caller renames."""
    tmp = "%s.new-%d-%s" % (path, os.getpid(), secrets.token_hex(6))
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL
                 | getattr(os, "O_NOFOLLOW", 0), 0o600)
    try:
        with os.fdopen(fd, "w") as fh:
            fh.write(content)
            fh.flush()
            os.fsync(fh.fileno())
        try:
            gid = pwd.getpwnam(group).pw_uid
        except KeyError:
            gid = pwd.getpwnam(owner).pw_uid
        os.chown(tmp, pwd.getpwnam(owner).pw_uid, gid)
        os.chmod(tmp, mode)
    except BaseException:
        try:
            os.unlink(tmp)
        except FileNotFoundError:
            pass
        raise
    return tmp


def atomic_write(path, content, mode, owner, group):
    """Temp + fsync + rename + directory fsync + read-back: path only ever
    holds the complete old or the complete new content, durably."""
    tmp = _stage_file(path, content, mode, owner, group)
    try:
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except FileNotFoundError:
            pass
        raise
    fsync_dir(os.path.dirname(path) or "/")
    with open(path) as fh:
        if fh.read() != content:
            raise RuntimeError(f"{path} did not read back as written")


def commit_files(files):
    """Commit several generated files (secret, config, state, known_hosts)
    as one set: every file is staged and fsynced first, the previous
    contents are snapshotted, then all are renamed (the state record
    last, as the commit marker the backup scripts gate on), directories
    fsynced and every file read back. Any failure rolls the already
    renamed files back to their snapshot, so the set is never half new.
    files: list of (path, content, mode, owner, group)."""
    staged = []
    snapshots = {}
    try:
        for path, content, mode, owner, group in files:
            if os.path.islink(path):
                snapshots[path] = None
            elif os.path.exists(path):
                st = os.stat(path)
                with open(path) as fh:
                    snapshots[path] = (fh.read(), st.st_mode & 0o777,
                                       st.st_uid, st.st_gid)
            else:
                snapshots[path] = None
            staged.append((_stage_file(path, content, mode, owner, group),
                           path, content))
        renamed = []
        try:
            for tmp, path, _content in staged:
                os.replace(tmp, path)
                renamed.append(path)
            for path in {os.path.dirname(p) or "/" for _t, p, _c in staged}:
                fsync_dir(path)
            for _tmp, path, content in staged:
                with open(path) as fh:
                    if fh.read() != content:
                        raise RuntimeError(f"{path} did not read back as written")
        except BaseException:
            for path in renamed:
                snap = snapshots[path]
                try:
                    if snap is None:
                        os.unlink(path)
                    else:
                        content, mode, uid, gid = snap
                        try:
                            group_name = pwd.getpwuid(gid).pw_name
                        except KeyError:
                            group_name = pwd.getpwuid(uid).pw_name
                        tmp = _stage_file(path, content, mode,
                                          pwd.getpwuid(uid).pw_name,
                                          group_name)
                        os.replace(tmp, path)
                except OSError:
                    pass
            for path in {os.path.dirname(p) or "/" for _t, p, _c in staged}:
                try:
                    fsync_dir(path)
                except OSError:
                    pass
            raise
    finally:
        for tmp, _path, _content in staged:
            try:
                os.unlink(tmp)
            except FileNotFoundError:
                pass


def ensure_key_pair(run, key, comment, owner):
    """The SFTP identity key pair: an existing private key is validated
    with ssh-keygen -y and its public half re-derived when missing or
    mismatched; a missing/invalid key is generated into temp files,
    validated, fsynced and renamed into place (public first, private
    last as the commit marker), so a partial key is never trusted.
    Returns the public key line."""
    if os.path.islink(key) or os.path.islink(key + ".pub"):
        raise ValueError("the SFTP key cannot be a symbolic link")

    def derive(path):
        code, out = run(["ssh-keygen", "-y", "-f", path], timeout=30)
        parts = out.strip().split()
        return " ".join(parts[:2]) if code == 0 and len(parts) >= 2 else ""

    existing = derive(key) if os.path.exists(key) else ""
    if existing:
        pub = ""
        if os.path.exists(key + ".pub"):
            with open(key + ".pub") as fh:
                pub = fh.read().strip()
        if " ".join(pub.split()[:2]) != existing:
            atomic_write(key + ".pub", f"{existing} {comment}\n",
                         0o644, owner, owner)
            pub = f"{existing} {comment}"
        os.chown(key, pwd.getpwnam(owner).pw_uid, pwd.getpwnam(owner).pw_uid)
        os.chmod(key, 0o600)
        return pub
    tmp = "%s.new-%d-%s" % (key, os.getpid(), secrets.token_hex(6))
    try:
        code, out = run(["ssh-keygen", "-t", "ed25519", "-N", "",
                         "-f", tmp, "-C", comment], timeout=60)
        if code != 0:
            raise RuntimeError(f"SSH key generation failed: {out[-300:]}")
        with open(tmp + ".pub") as fh:
            pub = fh.read().strip()
        if not derive(tmp) or derive(tmp) != " ".join(pub.split()[:2]):
            raise RuntimeError("SSH key generation produced an invalid key pair; refusing it")
        for path, mode in ((tmp, 0o600), (tmp + ".pub", 0o644)):
            os.chown(path, pwd.getpwnam(owner).pw_uid,
                     pwd.getpwnam(owner).pw_uid)
            os.chmod(path, mode)
            fd = os.open(path, os.O_RDONLY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
        os.replace(tmp + ".pub", key + ".pub")
        os.replace(tmp, key)
        fsync_dir(os.path.dirname(key) or "/")
        return pub
    finally:
        for path in (tmp, tmp + ".pub"):
            try:
                os.unlink(path)
            except FileNotFoundError:
                pass


class Helper:
    def __init__(self, args):
        self.a = args
        self.cfg_dir = "/etc/pgbackrest"
        self.cfg = os.path.join(self.cfg_dir, "pgbackrest.conf")
        self.include = os.path.join(self.cfg_dir, "conf.d")
        self.secret = os.path.join(self.include, "secret.conf")
        self.state_conf = os.path.join(self.cfg_dir, "provisioned.conf")
        self.public_keys = {}
        self.host_fingerprints = {}
        self.disable_required = False

    def run(self, argv, as_postgres=False, timeout=3600):
        cmd = (["runuser", "-u", "postgres", "--"] + argv) if as_postgres else argv
        # Zero environment inheritance: a fixed PATH/HOME/locale only, so
        # no inherited PG*/PGBACKREST_*/LD_* value can redirect a tool.
        env = {"PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
               "HOME": "/var/lib/postgresql" if as_postgres else "/root",
               "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
        done = subprocess.run(cmd, capture_output=True, text=True,
                              timeout=timeout, env=env,
                              stdin=subprocess.DEVNULL)
        return done.returncode, redact(done.stdout + done.stderr)

    def pgbr(self, *argv):
        return self.run(["pgbackrest", f"--config={self.cfg}",
                         f"--config-include-path={self.include}",
                         f"--stanza={self.a.stanza}", "--log-level-console=warn", *argv],
                        as_postgres=True, timeout=600)

    def psql(self, sql):
        return self.run(["psql", "-X", "-v", "ON_ERROR_STOP=1", "-qAt",
                         "-p", str(self.a.db_port), "-d", "postgres", "-c", sql],
                        as_postgres=True, timeout=120)

    @staticmethod
    def install_dir(path, mode, owner, group):
        if os.path.islink(path):
            raise ValueError(f"{path} is a symbolic link; refusing")
        os.makedirs(path, exist_ok=True)
        if os.path.islink(path) or not os.path.isdir(path):
            raise ValueError(f"{path} is not a plain directory; refusing")
        os.chown(path, pwd.getpwnam(owner).pw_uid, pwd.getpwnam(group).pw_uid)
        os.chmod(path, mode)

    @staticmethod
    def write_file(path, content, mode, owner, group):
        atomic_write(path, content, mode, owner, group)

    def secret_content(self, repos, req):
        """The secret file content for these repositories, built without
        writing: provision() commits it together with the config and the
        state record as one set (commit_files)."""
        self.install_dir(self.cfg_dir, 0o750, "root", "postgres")
        self.install_dir(self.include, 0o750, "root", "postgres")
        existing = ""
        if os.path.exists(self.secret) and not os.path.islink(self.secret):
            with open(self.secret) as fh:
                existing = fh.read()
        lines = [ln for ln in existing.splitlines() if ln.strip() and ln.strip() != "[global]"]
        have = {ln.split("=", 1)[0] for ln in lines if "=" in ln}
        for number in sorted(repos):
            name = f"repo{number}-cipher-pass"
            if name not in have:  # created once, never regenerated
                lines.append(f"{name}={secrets.token_hex(32)}")
            if S3_RE.match(repos[number]):
                # The screen is the source: a key pair saved there replaces
                # the stored one, so rotation needs no server edit.
                lines = [ln for ln in lines
                         if not ln.startswith((f"repo{number}-s3-key=", f"repo{number}-s3-key-secret="))]
                lines.append(f"repo{number}-s3-key={req['s3_access_key']}")
                lines.append(f"repo{number}-s3-key-secret={req['s3_secret_key']}")
        return "[global]\n" + "\n".join(lines) + "\n"

    def prepare_repos(self, repos, req):
        public_keys, fingerprints = {}, {}
        known_hosts = None  # content, committed with the config set
        protected = req.get("protected_paths", [])
        for number, spec in sorted(repos.items()):
            sftp = SFTP_RE.match(spec)
            if POSIX_RE.match(spec):
                canonical = canonical_local_path(spec)
                if unsafe_local_path(spec, protected) or unsafe_local_path(canonical, protected):
                    raise ValueError("a repository cannot be a system or live directory, or a parent of one")
                if os.path.islink(spec):
                    raise ValueError("a repository cannot be a symbolic link")
                if os.path.isdir(spec) and os.listdir(spec):
                    # A pre-existing non-empty directory is only ever the
                    # repository this helper already provisioned (owned by
                    # postgres); anything else is live data whose ownership
                    # must not change.
                    if os.stat(spec).st_uid != pwd.getpwnam("postgres").pw_uid:
                        raise ValueError(
                            "the repository directory already holds data owned by another user; refusing")
                parent = os.path.dirname(spec) or "/"
                os.makedirs(parent, mode=0o750, exist_ok=True)
                if os.path.islink(parent):
                    raise ValueError("the repository parent cannot be a symbolic link")
                # Only the repository directory itself changes owner;
                # pgBackRest creates everything below it as postgres. The
                # parent chain is created root-owned and never chowned.
                self.install_dir(spec, 0o750, "postgres", "postgres")
            elif sftp:
                self.install_dir("/var/lib/postgresql/.ssh", 0o750, "postgres", "postgres")
                key = f"/var/lib/postgresql/.ssh/pgbackrest_repo{number}"
                public_keys[number] = ensure_key_pair(
                    self.run, key, f"pgbackrest-repo{number}", "postgres")
                host = sftp.group(2)
                wanted = req["sftp_host_fingerprints"][number]
                code, out = self.run(["ssh-keyscan", "-T", "10", host], timeout=30)
                if code != 0 or not out.strip():
                    raise RuntimeError(f"could not read the SSH host key of {host}")
                scanned = [ln for ln in out.strip().splitlines() if ln.strip()]
                # Verify first: known_hosts carries only the scanned line
                # whose fingerprint matches this repository's screen
                # value, never before the check and never for another host.
                verified = [ln for ln in scanned if ssh_fingerprint(ln) == wanted]
                if not verified:
                    raise RuntimeError(
                        f"the SFTP host key fingerprint of repository {number} does not match the screen value")
                known = os.path.join("/var/lib/postgresql/.ssh", "known_hosts")
                if known_hosts is None:
                    kept = []
                    if os.path.exists(known) and not os.path.islink(known):
                        with open(known) as fh:
                            kept = [ln for ln in fh.read().splitlines() if ln]
                    known_hosts = kept
                known_hosts = [ln for ln in known_hosts
                               if not ln.startswith(host + " ")] + verified
                fingerprints[number] = wanted
        self.public_keys = public_keys
        self.host_fingerprints = fingerprints
        known_content = ("\n".join(known_hosts) + "\n") if known_hosts is not None else None
        return public_keys, fingerprints, known_content

    def provision(self, req):
        repos = req["repos"]
        for tool in ("pgbackrest", "psql"):
            if not shutil.which(tool):
                raise RuntimeError(f"{tool} is not installed on this server")
        self.install_dir("/var/log/pgbackrest", 0o750, "postgres", "postgres")
        state_parent = os.path.dirname(self.a.check_state)
        os.makedirs(os.path.dirname(state_parent), exist_ok=True)
        self.install_dir(state_parent, 0o750, "postgres", "postgres")
        secret = self.secret_content(repos, req)
        public_keys, fingerprints, known_content = self.prepare_repos(repos, req)
        daily = " ".join(n for n in ("1", "2") if n in repos)
        state_content = "\n".join([
            "# Generated from Settings > Backup. Do not edit by hand.",
            f"PGBACKREST_CONFIG={self.cfg}",
            f"PGBACKREST_INCLUDE={self.include}",
            f"DB_BACKUP_STANZA={self.a.stanza}",
            f'DB_BACKUP_REPOS="{daily}"',
            f"DB_BACKUP_WEEKLY_REPO={'3' if '3' in repos else ''}",
            f"DB_BACKUP_MONTHLY_REPO={'4' if '4' in repos else ''}",
            f"DB_PORT={self.a.db_port}",
            f"DB_NAME={self.a.db_name}",
            "DB_LIVE_PGDATA=/var/lib/postgresql/16/main",
            f"DB_CHECK_STATE={self.a.check_state}", ""])
        # Secrets, config, known_hosts and the state record commit as one
        # set (staged, fsynced, renamed, read back, rolled back on any
        # failure; state record last as the commit marker). From here a
        # failure may leave WAL archiving pointing at this set, so the
        # caller must disable it: disable_required says so.
        files = []
        if known_content is not None:
            files.append(("/var/lib/postgresql/.ssh/known_hosts",
                          known_content, 0o640, "postgres", "postgres"))
        files += [(self.secret, secret, 0o640, "root", "postgres"),
                  (self.cfg, render_config(repos, self.a.stanza, self.a.db_port),
                   0o640, "root", "postgres"),
                  (self.state_conf, state_content, 0o640, "root", "postgres")]
        self.disable_required = True
        commit_files(files)
        archive = (f"pgbackrest --config={self.cfg} --config-include-path={self.include} "
                   f"--stanza={self.a.stanza} archive-push %p")
        for sql in ("ALTER SYSTEM SET wal_level = 'replica'",
                    "ALTER SYSTEM SET archive_mode = 'on'",
                    "ALTER SYSTEM SET archive_timeout = '5min'",
                    f"ALTER SYSTEM SET archive_command = '{archive}'"):
            code, out = self.psql(sql)
            if code != 0:
                raise RuntimeError(f"WAL archiving setup failed: {out[-300:]}")
        self.psql("SELECT pg_reload_conf()")
        code, out = self.psql(
            "SELECT CASE WHEN current_setting('archive_mode') IN ('on','always') "
            "AND current_setting('wal_level') IN ('replica','logical') THEN 0 ELSE 1 END")
        if code != 0:
            raise RuntimeError(f"could not read the archiving state: {out[-300:]}")
        if out.strip().endswith("1"):
            code, out = self.run(["systemctl", "restart", "postgresql@16-main"], timeout=300)
            if code != 0:
                raise RuntimeError(f"PostgreSQL restart for WAL archiving failed: {out[-300:]}")
            for _ in range(60):
                code, _ = self.run(["pg_isready", "-q", "-p", str(self.a.db_port)], timeout=10)
                if code == 0:
                    break
                time.sleep(1)
        code, out = self.pgbr("info")
        verb = "stanza-upgrade" if code == 0 else "stanza-create"
        code, out = self.pgbr(verb)
        if code != 0:
            raise RuntimeError(f"{verb} failed: {out[-500:]}")
        code, out = self.pgbr("check")
        if code != 0:
            raise RuntimeError(f"pgBackRest check failed: {out[-500:]}")
        return {"provisioned": True, "repos": sorted(repos),
                "public_keys": public_keys, "host_fingerprints": fingerprints}

    def backup(self, req):
        results = {}
        for mode in req["modes"]:
            # A full copy may run for hours; 2 hours per mode, and the API
            # wait covers every mode of the run.
            code, out = self.run(["/bin/bash", os.path.join(self.a.lib_dir, "db-backup.sh"), mode],
                                 as_postgres=True, timeout=2 * 3600)
            results[mode] = {"ok": code == 0, "detail": out.strip()[-500:]}
        if not all(r["ok"] for r in results.values()):
            raise RuntimeError("pgBackRest backup failed: " +
                               "; ".join(f"{m}: {r['detail']}" for m, r in results.items() if not r["ok"]))
        return {"modes": results}

    def check(self, _req):
        code, out = self.run(["/bin/bash", os.path.join(self.a.lib_dir, "db-backup-check.sh")],
                             as_postgres=True, timeout=600)
        return {"healthy": code == 0, "detail": out.strip()[-500:]}

    def disable(self, _req):
        """WAL archiving off, idempotently: the ALTER SYSTEM values are
        always cleared, but PostgreSQL is restarted only when archiving
        is actually on or a restart is pending, so purging a connection
        that was never provisioned never bounces the database. Until
        this succeeds, disable_required stays set for the result."""
        self.disable_required = True
        for sql in ("ALTER SYSTEM SET archive_mode = 'off'",
                    "ALTER SYSTEM SET archive_command = ''"):
            code, out = self.psql(sql)
            if code != 0:
                raise RuntimeError(f"disabling WAL archiving failed: {out[-300:]}")
        self.psql("SELECT pg_reload_conf()")
        code, out = self.psql(
            "SELECT current_setting('archive_mode') || '|' || "
            "coalesce((SELECT bool_or(pending_restart) FROM pg_settings "
            "WHERE name IN ('archive_mode', 'wal_level')), false)")
        if code != 0:
            raise RuntimeError(f"could not read the archiving state: {out[-300:]}")
        mode, _, pending = out.strip().partition("|")
        if mode != "off" or pending in ("t", "true"):
            code, out = self.run(["systemctl", "restart", "postgresql@16-main"], timeout=300)
            if code != 0:
                raise RuntimeError(f"PostgreSQL restart failed: {out[-300:]}")
            for _ in range(60):
                code, _ = self.run(["pg_isready", "-q", "-p", str(self.a.db_port)], timeout=10)
                if code == 0:
                    break
                time.sleep(1)
            code, out = self.psql("SELECT current_setting('archive_mode')")
            if code != 0 or out.strip() != "off":
                raise RuntimeError("WAL archiving is still on after the restart")
        self.disable_required = False
        return {"provisioned": False, "disable_required": False}

    def purge(self, req):
        """Complete delete: WAL archiving off, then the pgBackRest
        configuration, its secret file (cipher and S3 keys), the SFTP
        private keys and known_hosts, and the provisioned record are
        removed and the directories fsynced. Repository data itself is
        never touched. Idempotent: a retry after a partial purge simply
        removes what is left."""
        self.disable(req)
        removed = []
        ssh_dir = "/var/lib/postgresql/.ssh"
        paths = [self.cfg, self.secret, self.state_conf,
                 os.path.join(ssh_dir, "known_hosts")]
        for number in RETENTION:
            paths.append(os.path.join(ssh_dir, f"pgbackrest_repo{number}"))
            paths.append(os.path.join(ssh_dir, f"pgbackrest_repo{number}.pub"))
        dirs = set()
        for path in paths:
            try:
                os.unlink(path)
                removed.append(os.path.basename(path))
            except FileNotFoundError:
                pass
            dirs.add(os.path.dirname(path) or "/")
        for path in dirs:
            try:
                fsync_dir(path)
            except FileNotFoundError:
                pass
        return {"provisioned": False, "disable_required": False,
                "purged": True, "removed": removed}

    def handle(self, req):
        validate_request(req)
        return getattr(self, req["action"])(req)


def main(argv=None):
    # Zero environment inheritance for this helper itself as well: tool
    # lookup (shutil.which) uses only the fixed system PATH.
    os.environ.clear()
    os.environ.update({
        "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
        "HOME": "/root", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"})
    parser = argparse.ArgumentParser()
    parser.add_argument("--request-dir", required=True)
    parser.add_argument("--lib-dir", required=True)
    parser.add_argument("--check-state", required=True)
    parser.add_argument("--stanza", required=True)
    parser.add_argument("--db-port", type=int, required=True)
    parser.add_argument("--db-name", required=True)
    parser.add_argument("--service-user", required=True)
    args = parser.parse_args(argv)
    if not re.fullmatch(r"[A-Za-z0-9_]+", args.stanza) or not re.fullmatch(r"[A-Za-z0-9_]+", args.db_name):
        print("invalid stanza or database name", file=sys.stderr)
        return 2
    request_path = os.path.join(args.request_dir, "request.json")
    result_path = os.path.join(args.request_dir, "result.json")
    lock_path = os.path.join(args.request_dir, ".lock")
    os.makedirs(args.request_dir, exist_ok=True)
    lock_fd = os.open(lock_path, os.O_RDWR | os.O_CREAT
                      | getattr(os, "O_NOFOLLOW", 0), 0o600)
    with os.fdopen(lock_fd, "a+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if not os.path.exists(request_path):
            return 0
        result = {"ok": False, "detail": "request refused"}
        request_id = ""
        try:
            fd = os.open(request_path, os.O_RDONLY
                         | getattr(os, "O_NOFOLLOW", 0))
            with os.fdopen(fd) as fh:
                info = os.fstat(fh.fileno())
                if info.st_size > 65536:
                    raise ValueError("request file refused")
                if info.st_uid != pwd.getpwnam(args.service_user).pw_uid:
                    raise ValueError("request file owner refused")
                req = json.load(fh)
            request_id = str(req.get("request_id", ""))
            helper = Helper(args)
            outcome = helper.handle(req)
            result = {"ok": True, "action": req["action"], **outcome}
        except Exception as exc:  # the result file is the report; never crash silently
            result = {"ok": False, "detail": redact(str(exc))[-1000:]}
            helper = locals().get("helper")
            if helper is not None:
                # A failed SFTP provision still returns the public key and
                # host fingerprint, so the screen can show what to install
                # on the other building before saving again.
                if helper.public_keys:
                    result["public_keys"] = helper.public_keys
                if helper.host_fingerprints:
                    result["host_fingerprints"] = helper.host_fingerprints
                if helper.disable_required:
                    result["provisioned"] = False
                    result["disable_required"] = True
        finally:
            try:
                os.unlink(request_path)
                fsync_dir(args.request_dir)
            except FileNotFoundError:
                pass
        result["request_id"] = request_id
        result["at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        atomic_write(result_path, json.dumps(result), 0o600,
                     args.service_user, args.service_user)
    return 0


if __name__ == "__main__":
    sys.exit(main())
