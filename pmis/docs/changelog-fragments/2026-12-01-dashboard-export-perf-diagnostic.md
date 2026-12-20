## 2026-12-01 (changed): Diagnostic timing measurement for dashboard export
**Changed**
- We added a diagnostic-only test in the performance test, recording the export part times (the single calculation, the three together, file building) and the query plans inside `dash_overview`.
- With no change to behaviour, permissions or the time limit (2000 milliseconds), and no change to production code.
- The aim is knowing why the export exceeds the limit on 1000-site data before fixing it in a separate request.
