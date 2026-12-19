# Report PDF engine direct activation (DIRECT-ACT-48, migration 99975)

Excel export already runs on the one internal spreadsheet engine with a hidden
template identity and structure protection, and report templates already
publish, archive, default and instantiate from the screen. The PDF engine was
the remaining gap: it read the server environment (`PDF_CHROMIUM_PATH`,
`PDF_CHROMIUM_NO_SANDBOX`) and told an admin to install Chromium by hand.

Now the admin activates, deactivates, tests and clears the PDF engine from
Settings > PMO export: `pdf_engine_enabled` (on by default, so nothing
changes until an admin acts), `pdf_chromium_path` (empty auto-detects the
usual server paths; an admin-entered standard Chromium location wins, any other path is refused at save and test time) and
`pdf_no_sandbox` (off by default). `POST /settings/pmo-exports/pdf-test`
renders one small test page through the same engine and config without
saving; `DELETE /settings/pmo-exports/pdf-engine` clears the activation
through the same audited save door. No server environment and no code after
entry. Migration 99975 with its byte-identical mirror; contract 0.15.99975.

Every PDF consumer reads the one central `pmo_exports` activation through
`pdf_engine_cfg()` (the no-session reader of the three engine fields in the
same migration 99975): the PMO site package and bulk export, the executive
weekly pack (its precheck and its render), and the public health check,
which answers `disabled` for a switched-off engine, `missing` for a missing
admin-entered path without falling back to the usual paths, and never
returns the path. A failed central read fails a render closed instead of
using defaults. The web mock carries the engine fields on the settings
read and answers the pdf-test and clear calls like the API door.
The installer no longer writes or keeps the old PDF environment lines: an
update drops them, so the screen setting is the only activation.
