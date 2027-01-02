# Excel security (items 4–9, Ahmed 2026-12-16)

One Excel security layer around the one import engine. No surface parses an uploaded workbook on its
own: every upload passes the same gate, isolated extraction (guard inside it) and identity verification, in this
order, before a single row is read.

## The pipeline

1. **Gate** (`imports/excel-upload-gate.ts`, item 7) — per-person upload rate limit
   (`rate_limit_per_minute`), then the existing clamd
   virus scanner (the same scanner document storage uses; previously a parsed-and-staged workbook
   that was never stored bypassed it). Failure mode from the settings: `fail_closed` refuses,
   `fail_open` flags `pending_rescan` for the existing nightly rescan.
2. **Isolated extraction** (`imports/excel-worker.ts`, item 6) — the one and only parse of an
   uploaded workbook runs in a separate reader process (stripped environment, own process group),
   bounded by the settings: heap cap plus resident-memory ceiling, processor-time limit, wall-clock
   timeout that kills the process group, bounded concurrency and queue. Inside that process the
   guard (`imports/xlsx-guard.ts`, item 5, one copy)
   refuses non-allowlisted OOXML parts (macros, ActiveX, embeddings, external links, connections,
   query tables, pivot caches, custom XML, unknown parts), duplicate parts, path traversal and XXE
   (`DOCTYPE`/`ENTITY`/stylesheet instructions, external relationships except ordinary hyperlinks),
   the prefixed-SpreadsheetML rewrite runs and is re-guarded, and the engine extracts every cell
   against the settings limits (file size, uncompressed size, entries, sheets, rows, columns, cell
   text length, total cells). The API process receives only the extracted values as bounded JSON,
   re-validates them against the same limits, and builds its model from the extraction: it never
   re-parses, re-guards or re-rewrites the uploaded bytes, and no setting moves the parse back
   into the API process — isolation is a floor, not a switch.
4. **Signed identity** (`imports/excel-identity.ts`, item 4) — issued templates carry an HMAC-SHA256
   signature in the hidden `_tpl` sheet over template id, project scope (register/stream/module),
   source, version, header checksum, field-set hash, per-part checksums, the exact sheet set,
   issuer and issue time. The engine verifies it before trusting the template id. A present but
   wrong signature is always refused; an unsigned or foreign template is refused by default
   (ARCH46-26, migration 999731: `require_signed_template` on, `allow_legacy_unsigned` off)
   and follows the settings only when an admin relaxes both switches explicitly. The plain
   `_tpl` aliases a surface acts on (`register_key`/`stream`, `data_sheet`) are bound to the
   signed identity, and the issued header structure is exact (an added column refuses the
   file on the template-profile and staff surfaces, as a renamed one always did). The check
   runs before any row is read or staged, so a refused file writes nothing — no partial
   write, and a preview (staff preview, staged batch/proposal) writes no target rows.
   Key: `SHAM_EXCEL_SIGNING_KEY`, else HKDF
   from the required `SHAM_CONTEXT_KEY`; `SHAM_EXCEL_SIGNING_OLD_KEYS` are verify-only for rotation.

## Settings, permissions, storage, audit (items 8–9)

- **Settings engine**: the guarded setting `imports.excel_security` (migration 10910, mirror
  `db/sql/10910_excel_security_settings.sql`), read through `excel_security_cfg()` and mirrored in
  the process cache (`imports/excel-security.ts`, refreshed on module init and on every save).
  Screen: Settings > Data > Imports > Excel security (EN/AR), every switch and limit, with bounds
  validated in the screen, the API schema and the database door again.
- **Permissions engine**: reading needs a signed-in user; changing needs a System Admin or a
  `settings` edit delegate for all regions (`calc_require_admin('settings', true)` in the door,
  `requireAdmin('settings', 'edit')` in the API), with reason and If-Match. No new permission key,
  role or secret. Each import surface keeps its own rights door unchanged — the layer adds checks,
  it never widens a right.
- **Storage engine**: the scanner is document storage's clamd (`documents/clamav.ts`), configured by
  the same `MALWARE_SCAN`/`CLAMD_*` environment; stored files keep their envelope, scan status and
  quarantine behaviour. `retention_days` bounds how long import artefacts and rejection records are
  kept. The signing key never enters the database or the settings.
- **Audit engine**: settings changes write `excel_security_update` with before/after and reason;
  rejections are written to the System Log by each surface's existing refusal door with the reason
  code (`malware`, `malware_scan_unavailable`, `rate_limited`, `identity_signature_invalid`, guard
  reasons); acceptances carry `identity_status` and `scan_status` in the success log line. The
  `audit_rejections`/`audit_acceptances` switches are recorded in the settings.

## Surfaces (all through the engine)

| Surface | Entry |
|---|---|
| Template imports (register/stream/master batches) | `openWorkbook` with gate, in `templates/import.service.ts` |
| Template profiles (holidays, lists, daily plan, companies) | `runTemplateImport` → `openWorkbook` with gate |
| Structure proposals upload | `openWorkbook` with gate |
| Staff registry import | `openWorkbook` with gate (own parser removed) |
| Master import (legacy) | `extractGuardedWorkbook` with gate; stored-file re-read keeps gate + isolated extraction |
| Client-setup migration import | gate + isolated extraction, rows read from it, then the staging profile |
| Free-layout / OOXML reader | only over the isolated reader's extraction |

System-generated workbooks (exports, weekly pack base, error reports) are not uploads and do not
pass the gate; they are written by the export engine, and when one is reopened (weekly pack) that
parse also runs only in the isolated reader, with resource floors sized for the product's own
exports.
Excel **downloads** have their own per-person rate in the same settings
(`download_rate_limit_per_minute`, migration 10920, EXCEL-07 / decision 335): template downloads
and xlsx exports count against it (429 `rate_limited` with `Retry-After` past it, counted apart
from uploads), replacing the operational `rate.export_per_minute` for Excel downloads; a PDF pack
is not Excel and keeps the operational limit.

## Defaults

Enabled, worker on, scan required and fail-closed, 10 uploads and 10 Excel downloads/person/minute, 5 MiB file,
40 MiB uncompressed, 500 parts, 128 sheets, 100000 rows, 512 columns, 32767 chars/cell,
2000000 cells, worker 15 s / 256 MB, retention 30 days, signed template identity required
(legacy unsigned templates refused unless an admin relaxes the switches explicitly).
