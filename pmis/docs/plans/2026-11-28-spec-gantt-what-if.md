# Spec: what-if on the Gantt (web only, stacked on the critical path PR)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Choices
- `whatIf(model, code, delta)` in `lib/gantt.ts`: the chosen open stage and the open dated stages after it move by `delta` calendar days (durations kept); a stage with an actual date stays and ends the push. Because the Gantt is a finish-to-start chain this is the same move a real delay would cause.
- The result: new finish, finish shift, variance against the last baseline, and the stages that would be dated before the one they wait for.
- Only a picture on the screen: state lives in the component, nothing is saved, no API, no migration, the Gantt stays read only. The scale widens so the real dates and the dashed ghosts share one ruler.
- English and Arabic, tooltip, tests.
