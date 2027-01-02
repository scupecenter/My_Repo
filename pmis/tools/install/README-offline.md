# Offline install (ARCH46-42)

The installer previously always reached the network (apt, NodeSource, PGDG, npm registry,
MinIO download). For a customer server with no internet:

1. On a connected machine with the same Ubuntu release and architecture, from the repo root:
   `pmis/tools/install/offline-bundle.sh build /path/bundle`
   This collects the full dependency closure of every package the installer
   names (base, PostgreSQL 16, ClamAV, restic, pgBackRest, fail2ban,
   unattended-upgrades, certbot, ufw) as `.deb` files, the pinned Node >= 24 tarball, an
   npm cache warmed with the exact tarballs every app lockfile (api, web, connectmobile)
   resolves to, and the MinIO binary (plus `mc` when the build machine has it). It writes
   `BUNDLE.json` (node/arch/Ubuntu/built-at/counts) and `SHA256SUMS` fingerprints for
   every file. Set `BUNDLE_SIGN_KEY=<gpg key id>` to also sign `SHA256SUMS`
   (`manifest.sig`), so fingerprints cannot be regenerated after tampering.
2. Carry the bundle to the server (USB/local copy) and verify before installing:
   `offline-bundle.sh verify /path/bundle` — fails closed on any fingerprint mismatch,
   missing part, unlisted extra file, or a `BUNDLE.json` that does not name Node >= 24,
   an architecture and an Ubuntu release. With `BUNDLE_REQUIRE_SIGNATURE=1` a valid
   signature over `SHA256SUMS` is required too.
3. Install with the bundle:
   `OFFLINE_BUNDLE=/path/bundle sudo -E bash pmis/tools/install/install-ubuntu.sh`
   (or `eval "$(offline-bundle.sh env /path/bundle)"` first, then run the installer;
   `env` also exports `OFFLINE_STRICT=1` and the offline npm settings).
   The installer verifies the bundle (fingerprints, required parts, Ubuntu release and
   architecture) before any change, then apt installs the bundled .debs in one
   `--no-download` transaction, Node unpacks from the tarball to `/usr`, PostgreSQL comes
   from the bundle, npm runs `--offline` against the bundled cache and MinIO/`mc` come
   from `bin/`. The ClamAV sub-installer reads the same variable; backup needs
   no sub-installer (Settings > Backup prepares it from the bundled tools). No step
   falls back to the network silently: a missing part or package aborts by name. Notes:
   Let's Encrypt (ACME) needs the network, so choose own/self-signed/existing certificate
   offline; ClamAV signatures are not updated offline; periodic unattended-upgrades
   network checks stay off.
4. Upgrade is the same path with a newer bundle: verify, then the normal update flow;
   the previous bundle is kept until the health gate passes, so rollback needs no network.

Tests: `pmis/tools/install/test-offline-bundle.sh` (good bundle, tamper, missing part,
unlisted file, unusable BUNDLE.json, required signature, installer wiring).
