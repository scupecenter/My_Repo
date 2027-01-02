## 2026-12-01 (change): the dashboard delay card reads stop and delay periods once (migration 3010)
**Change**
- The delay card calculation (`dash_sec_delay`) used to re-search stop periods and approved and proposed delay periods for each delay day, and now reads them once per call (about 340 milliseconds on 1000 sites).
- Exactly the same results, with no change to numbers, permissions or settings. A test was added comparing the delay section before and after the change.
