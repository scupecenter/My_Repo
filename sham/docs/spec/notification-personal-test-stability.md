# Profile > Notifications test: no dependence on order or load

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Test only. `apps/web/src/pages/notificationPersonal.test.tsx` runs the same flow in English and Arabic against one mock that keeps its state between the two runs.

- Each run reads the current state of the e-mail or in-app box and the do-not-disturb switch before it flips them, and expects the opposite after the save. It no longer assumes what the other run left behind.
- The run waits for the save to finish (the Save button is disabled again) before it reads the boxes, so it does not read the draft before the server answer.
- The first lookups wait up to 10 seconds and each run may take up to 45 seconds, for a loaded CI runner.

No screen, endpoint, migration, setting or contract change.
