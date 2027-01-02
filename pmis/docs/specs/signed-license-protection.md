# Signed-license protection and protection screen

Migration 9968, contract 0.15.9968, settings `sales.protection`. Ahmed order 2026-12-12 22:23 EET
(protection items 1+4; direct install, no package). Stacked on the signed-update trust (9967) in the
same carrier; the installer scripts and integrity manifest files are not touched here.

## Item 1 — vendor-signed license with actual gates

- **Document.** `{payload, signature}` JSON. Payload: `license_id`, `issued_to`, `edition`
  (standard/professional/enterprise/null), `seat_limit` (null = unlimited), `modules` (empty =
  every module), `issued_at`, `expires_at` (null = perpetual), `grace_days` (0-365). Signature is
  base64 Ed25519 over the canonical JSON of the payload (keys sorted at every depth).
- **Offline verification.** `POST /sales-readiness/license/import-signed` verifies the signature in
  the API against the vendor public key — the signed-update key infrastructure (9967):
  `SHAM_VENDOR_PUBLIC_KEY_PEM` / `SHAM_VENDOR_PUBLIC_KEY_PATH`, else the embedded
  `tools/install/trusted-update-key.pub`. Those two environment variables exist for the
  isolated retest below only (a throwaway test key on a test machine); they are not an
  install or update path and never substitute the signed-update trust root, which is the
  shipped `trusted-update-key.pub` alone with no environment override. The private key stays offline with the vendor
  (`tools/vendor/sign-license.mjs` signs on the vendor machine only). While the release placeholder
  key is installed, imports are refused with a clear message; existing use keeps working.
- **Forged/unsigned rejected.** Unsigned, forged, malformed or wrong-key documents are refused
  (422), recorded in `protection_events`, audited (`protection_license_rejected`) and notified to
  System Admins through the central notifications unit (`sales_license_rejected`). A verified import
  supersedes the previous license, is audited (`license_import_signed`), recorded and notified
  (`sales_license_imported`); re-importing the same document is idempotent.
- **No unsigned path.** While `require_signed_license` is on (default), a database trigger refuses
  any change to seats/modules/edition/expiry/grace that does not arrive inside a signed import, so
  the 9966 admin form can no longer forge entitlements.
- **Actual gates, no kill-key.** Gates refuse only NEW use: a new active user past the signed seat
  limit (database trigger on user insert, every writer), a module outside the signed list
  (`license_module_gate`, and `license_module_allowed` re-pointed at the signed state), and new
  seat/module use after expiry plus grace. Existing users, data and the settings screens keep
  working; an admin can always import a renewed signed license or change the protection settings.
  There is no remote switch and no kill-key. No signed license (or an unsigned 9961 key) sets no
  gate at all. A module refusal by the global guard is recorded (`gate_refused`, audited,
  notified under `notify_on_gate`) in the refused actor's own verified context before the 403.
  The module gate judges every PMO/Connect feature route through one central route map
  (`licenseModuleForPath`), so no undecorated side path exists; core, settings, admin and
  sales-readiness routes stay open under any license. The seat trigger and
  `license_module_gate` are the writer doors.
- **Grace and warnings.** `license_signed_state` reports active / in_grace / expired / unsigned /
  not_activated with seats used/remaining, modules, expiry, grace end and warnings (unsigned
  license, expiry approaching within `warn_days`, in grace, seats at 90%+). Expiry warnings run
  through `sales_protection_expiry_notify` (daily-job door, central unit, once per person/title/day).
- **Full settings.** `sales.protection`: enabled, require_signed_license, enforce_seats,
  enforce_modules, enforce_expiry, warn_days, notify_on_reject / notify_on_gate / notify_on_import /
  notify_license_expiry, integrity_status / integrity_detail / integrity_checked_at. Admin-only,
  reason, etag, audited; bilingual screen.

## Item 4 — protection settings screen

Settings > Data > Sales readiness > Protection (`GET /sales-readiness/protection`): installed
version, vendor/update key fingerprint (and whether a real vendor key is installed, plus the
trusted fingerprint from 9967), signed-license status with seats/modules/expiry/grace/warnings,
integrity status (read from the integrity manifest file when present —
`SHAM_INTEGRITY_MANIFEST_PATH` or `integrity-manifest.json` — else the integrity status field in the
protection settings), the full protection settings form, the signed-license import form, and the
rejection/tamper log (`protection_events`, latest 100). Fully bilingual (Arabic/English, RTL).

## Isolated-retest steps

1. Generate a throwaway Ed25519 key pair on the test machine; put the public key in
   `SHAM_VENDOR_PUBLIC_KEY_PEM` (isolated retest only; or replace the placeholder file in the isolated copy only).
2. Sign a license: `node tools/vendor/sign-license.mjs --private-key <test key> --license-id
   TEST-1 --issued-to "Isolated test" --seats 2 --modules pmo --expires <tomorrow> --grace-days 0`.
3. Import it in Settings > Data > Sales readiness > Protection; expect status active, seats and
   modules shown, an import event in the log and a central notification.
4. Import the same document with one payload character changed, and an unsigned document; expect
   422 refusals, rejection rows in the log, and the active license unchanged.
5. With seats at the limit, add a user; expect refusal naming the seat limit. Check an unlicensed
   module through `GET /sales-readiness/entitlements/module/<name>`; expect allowed=false.
6. Sign and import an expired license (grace 0); expect new seats/modules refused while existing
   users, data and the protection screen keep working (no kill-key), then re-import a valid license
   and expect the gates to open again.
7. Confirm the protection screen shows version, key fingerprint, license status, integrity status
   (settings field, then manifest file when present) and the rejection log, in Arabic and English.
