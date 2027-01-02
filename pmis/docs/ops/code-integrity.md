# Code integrity fingerprint and immediate alert (migration 9656)

Sham fingerprint over **all code files**: a vendor-signed manifest lists the SHA-256 of every code
file; the installed copy verifies the Ed25519 signature and every hash at start-up and on the
configured interval. File modification, a missing/added code file, an unsigned or badly signed
manifest, and an unsigned update attempt are detected, logged, audited
(`code_integrity_detected` / `code_integrity_alert`) and alerted immediately through the central
notifications (`security_alert`) to the configured recipients. A root user on the client server
can still patch the check itself: this is tamper evidence plus an immediate alert, not a lock.

## Packaging (vendor side)

The private key is generated once, kept offline, and never ships to a client. The public key is
embedded at packaging beside the install tools (`trusted-update-key.pub` with its fingerprint);
the same vendor key entered by the owner in Settings > Activation stays sealed in the database,
governs in-application verification, and is never written to a server file.

```bash
node pmis/tools/install/code-integrity.mjs keygen \
  --private vendor-private.pem --public pmis/tools/install/trusted-update-key.pub
node pmis/tools/install/code-integrity.mjs generate \
  --root . --key vendor-private.pem --out pmis/integrity-manifest.json
node pmis/tools/install/code-integrity.mjs verify \
  --root . --manifest pmis/integrity-manifest.json \
  --public-key pmis/tools/install/trusted-update-key.pub
node pmis/tools/install/code-integrity.mjs verify-update \
  --descriptor update.json --public-key pmis/tools/install/trusted-update-key.pub
```

Exit codes: `0` clean/signed, `1` tamper or unsigned update, `2` usage/unreadable input. The
update flow runs `verify` (and `verify-update` for an update descriptor) before applying anything;
the API also verifies at start-up and every `check_interval_minutes`, and checks
`SHAM_UPDATE_DESCRIPTOR` when set.

## Settings (Settings > Registry, bilingual, System Admin, reason + step-up)

- `security.code_integrity`: `enabled` (on), `strict_mode` (off; on = refuse to start on
  tampering), `check_interval_minutes` (60), `exclusions` (path patterns), `manifest_path`,
  `public_key_pem` (screen-entered vendor key), `code_root` (empty = auto-detected).
- `security.integrity_alerts`: `enabled` (on), `channels` (`in_app`, `email` by default; also
  `sms`, `whatsapp`, `push` through the central notification policy/matrix),
  `recipient_user_ids` (empty = System Admins), `recipient_roles` (`system_admin`),
  `throttle_minutes` (60 between repeat alerts of the same kind), `alert_on_tamper`,
  `alert_on_unsigned_update`.

Environment overrides: `SHAM_CODE_ROOT`, `SHAM_INTEGRITY_MANIFEST`, `SHAM_UPDATE_DESCRIPTOR` (never the key). A missing manifest before packaging generates one is a start-up warning
only (a finding in strict mode), so a fresh source install is never bricked by default.

## Retest steps (protection checks)

1. Generate a key pair and a signed manifest on a fixture/copy tree (`keygen`, `generate` above);
   `verify` exits 0 (clean passes).
2. Modify one code file; `verify` exits 1 naming `modified: <path>`. Restore it; add a code file
   (`added:`) and remove one (`missing:`); each exits 1.
3. Strip the manifest signature; `verify` exits 1 (`unsigned_manifest`). Verify with a different
   public key; exits 1 (`bad_signature`).
4. `verify-update` on a descriptor without a signature exits 1 (`unsigned_update`); a correctly
   signed descriptor exits 0.
5. In the installed system: tamper a code file, restart (or wait one check interval) and confirm
   the immediate bilingual `security_alert` notification to the configured recipients, the
   `code_integrity_detected` + `code_integrity_alert` audit rows, and that a repeat inside
   `throttle_minutes` is audited but not re-alerted. With `strict_mode` on, start-up refuses.
6. Automated: `bash pmis/tools/install/test-code-integrity.sh` and the API spec
   `apps/api/test/code-integrity.test.ts` (clean passes, tamper detected, alert emitted).
