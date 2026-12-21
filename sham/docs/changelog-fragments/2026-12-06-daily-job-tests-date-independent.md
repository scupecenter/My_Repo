## 2026-12-06: Daily-job and snapshot tests do not depend on the run date
**Changed**
- The daily-job tests (Q84) pre-record the due dashboard snapshots, so the snapshot step in them stays idle on any day; the snapshot-scheduling test (Q127) takes one snapshot however many due dates meet in the catch-up window (a month end beside a Sunday); and the heavy snapshot tests get a longer timeout. The system's own behaviour does not change.
