# File protection item 7 — quarantine encryption/scan, identity bytea, real Marketplace scan (2026-12-16)

- Held inbound files are really scanned with clamd on receipt and sealed AES-256-GCM before they sit in the
  database (authenticated data binds source + content hash); infected bytes are refused, an unavailable
  scanner holds them sealed and marked unscanned (or refuses, by setting), attach opens, verifies the hash,
  refuses infected bytes and scans legacy/unscanned rows before the normal upload. Retention honours
  `files.quarantine.quarantine_retention_days`. Migration 12242.
- Identity bytea (logo, login backgrounds): type decided from bytes, metadata stripped by re-encode, really
  scanned (refused when the required scan cannot give a verdict), sealed at rest; reads open transparently,
  legacy plaintext rows read until their next upload reseals them.
- Marketplace releases: the package itself is uploaded (`POST /settings/marketplace/releases/package`),
  hashed server-side (the fingerprint), scanned with clamd, stored encrypted through ProtectedStorage, and
  `scan_status` is derived from that verdict. Client-sent scan_status/scan_result/scanned_at/fingerprint are
  refused; metadata-only recording is refused while `marketplace_require_package_scan` is on (default) and
  otherwise records scan_pending, never scan_pass. `POST /settings/marketplace/releases/{id}/rescan`
  re-scans the stored package (signature updates) and disables a release that no longer passes.
- Settings: `files.quarantine` at `GET`/`PUT /settings/file-protection` (migration 12241).
- Contract 0.15.12242. Tests: `test/quarantine.test.ts` (seal/open/AAD/tamper, real INSTREAM verdicts,
  identity strip+scan+seal).
