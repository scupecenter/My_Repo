# Install, upgrade and rollback (on-prem)

How one installation is put on the customer's server, moved to a newer release, and moved back.
This is the operator procedure for PMO bundle J-5 (migrations 9960–9968, spec
`docs/specs/pmo-bundle-j5-sales-readiness.md`). The database record of the installation lives in
`installation` (the installed version) and `installer_runs` (the journal of runs), visible in
Settings > Data > Sales readiness.

## Install (first time)

Run the installer on the customer's server as root:

```sh
sudo bash pmis/tools/install/install-ubuntu.sh
```

The installer creates the system user and database, applies every numbered migration folder in
order (see the `installer-migration-glob` test), records the SHA-256 of each applied migration
(`migration-checksums.sh`, trust on first use), and runs the health gate (`health-gate.sh`). The
installer refuses to download anything unverified (pinned, checksummed downloads) and refuses to
run when a recorded migration differs from the shipped file.

After the install, the admin completes the setup wizard in Settings > Data > Sales readiness
(domain, branding, identity, MFA; license and backup recommended), and activates the license key
(see customer guide 10). The installation row records version `0.15.9968` once migrations
9960–9968 have applied (each of 9965–9968 moves the row to its own contract version).

What the installer enforces, and what it does not claim: encryption at rest, RLS with
definer-only writes, the append-only audit log with its hash chain, and step-up authentication
where the API requires it (license revoke, restore request). No compliance claim is made here:
C-11 (data protection) and C-13 (load) are documented verification items, not claims.

### Vendor key (required before the first production start)

The API refuses to start in production without an active vendor key (ARC-21, decision 806). Both installers check this
first (`tools/install/check-trust-bundle.mjs`) and stop before the database changes when the key is missing. The vendor
creates the key once, on the vendor machine and outside any repository:

```sh
bash pmis/tools/vendor/release-key.sh generate <vault folder>
```

and ships the public `trust-bundle.json` from that folder as `pmis/tools/install/trust-bundle.json`. The private key stays
in the vault. With Docker Compose another file can be named with `TRUST_BUNDLE_FILE=<path>`.

### Files of applied migrations never change

An installed server stores the SHA-256 of every migration it applied and refuses an update when the shipped file differs,
even in a comment. Correct a shipped migration with a new one. `tools/checks/check-applied-migrations.sh` checks this in
CI. When an old file cannot run on an empty database any more, help it in `sham_compat_before` / `sham_compat_after`
(`tools/install/lib-migrate.sh`), which only a first install reaches.

## Upgrade (in place)

```sh
sudo bash pmis/tools/install/update.sh
```

`update.sh` does, in order:

1. Refuses when there is no previous installation. Both the current
   `/etc/sham/install.conf` and the legacy `/etc/gsdn-pmis/install.conf` are accepted;
   the legacy file is migrated by `migrate-layout.sh`, never refused before it runs.
2. Requires a vendor-signed update package (`SHAM_UPDATE_PACKAGE=<dir>`) and verifies it
   before anything is applied (see Signed updates below). A plain `git pull` is never an
   update path for an installed copy, and there is no environment opt-out.
3. Brings the installation to the current layout (`migrate-layout.sh`).
4. Raises the nginx `proxy_read_timeout` to at least 300 s when it is lower.
5. Gives the document store back to the service user when a folder inside it is owned by root.
6. Runs the new copy of `install-ubuntu.sh --update`, which applies the new numbered migrations,
   rebuilds, restarts the API and the web app, and runs the health gate. Data and settings are kept.

Then, in Settings > Data > Sales readiness, record the run (kind `upgrade`, from/to version,
status, the pre-update backup reference, a reason). A successful recorded upgrade moves the
installed version to the new version; a failed run changes no version. The pre-update backup is
taken automatically by the installer before anything changes (`pre-update-backup.sh`: a `pg_dump`
custom-format dump in `/var/backups/sham/pre-update`, verified readable with `pg_restore -l`,
newest 3 kept).

## Rollback

```sh
sudo bash pmis/tools/install/rollback.sh              # code only
sudo bash pmis/tools/install/rollback.sh --with-db    # code and database
```

- Code only: the API and the web app swap back to the previous release (`.old` folders). Use it
  only when the previous release still runs on the migrations the update applied.
- With `--with-db`: the database is restored from the newest pre-update dump. Everything entered
  after the dump is lost: the current database is renamed (never dropped) to
  `<name>_before_rollback_<UTC time>` so it can be put back, and a failed restore puts it back
  automatically. Settings (`sham.env`, certificates, document store) are not touched.
- Rolling back twice returns to the newer release. The health gate runs after the rollback; a
  failed gate is a warning, not a silent pass.

Then record the run in Settings > Data > Sales readiness (kind `rollback`, status `ok`). A
successful recorded rollback moves the installed version back to the version rolled back to.

## Checksums

`verify-migration-checksums.sh` compares every recorded migration with its shipped file and stops
the install on the first mismatch, before anything else changes. A migration whose file is no
longer shipped is skipped. Never edit an applied migration file: the installer will refuse it.

## Signed updates (vendor key)

Installed copies accept updates only as packages signed with the vendor private key, kept offline by the vendor and never shipped or stored on the client server. The installed system carries only the vendor public key (`pmis/tools/install/trusted-update-key.pub`, replaced with the real key at release packaging) and verifies, before anything is applied: Ed25519 signature over the manifest, artifact SHA-256, signing-key fingerprint, from-version compatibility, and to-version strictly newer than the installed version (downgrades refused; rollback stays the separate `rollback.sh` path). Unsigned, tampered, wrong-key or downgrade packages are refused. `update.sh` always requires a verified signed package (`SHAM_UPDATE_PACKAGE=<dir>`): there is no plain-pull path and no environment variable that disables verification or substitutes the trusted key — the trust root is the shipped `trusted-update-key.pub` only, and while that file still carries the release placeholder every package is refused (fail-closed) until release packaging installs the real vendor key. Policy and trusted fingerprint are in Settings > Data > Sales readiness (signed-update trust), require-signed on and allow-downgrade off by default; those database settings govern the in-system package journal and never disable or weaken the script gate above, and in-system settings and configuration are never blocked by this gate. Key rotation: the new public key arrives inside a commit signed by the old key (the signed package fast-forwards to exactly that commit), and then verifies the next update. There is no revocation list in the verifier: a compromised key is replaced by shipping the replacement public key in a package signed by the old key where that is still possible, or by re-installing the trusted key file through the vendor's out-of-band channel, and recording the new trusted fingerprint in Settings.
