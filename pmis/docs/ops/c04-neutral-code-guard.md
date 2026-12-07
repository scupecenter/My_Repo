# C-04: the neutral-name guard widened to code and mirrors (baseline-guarded)

`tools/checks/check-neutral-code.sh` runs in CI next to the live-docs check. It scans code
(`apps/api/src`, `apps/web/src`), the database mirrors (`db/sql`), design files, the install
tooling, `docs/reference`, `docs/spec` and `tests` for the same word list as the docs check,
minus the one IANA time zone value that is stored as product data.

The C-04 inventory counted 135 live offender files at the baseline date; their renames land in
small PRs under the C-04 spec. Until then the guard holds the line: a file on
`tools/checks/neutral-code-baseline.txt` is tolerated, a NEW file naming the country, the former
platform or a competitor tool fails the build. When a rename PR cleans a file, its baseline row
is deleted in the same PR (the check reports cleaned rows).

Product data stays out of scope: region names, the vendor register key, real file names
on disk (`/etc/sham`, and the legacy `GSDN_*.html` design and reference files still in the
tree until their own rename PRs). CHANGELOG, merged migrations, the i18n bundles and lock files
are not scanned.
