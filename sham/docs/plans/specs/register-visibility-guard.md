# Register read-visibility guard (LH-6)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Order: (1) this guard, report only; (2) the list of differences goes to review; (3) the visibility change itself, only after the list is reviewed. This PR is step 1.

Files: `tools/check-register-visibility.mjs`, `tools/register-visibility-baseline.json`, a report step in `.github/workflows/ci.yml`.
