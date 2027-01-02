## 2026-12-05 (added): Merge-queue check batches
**Added**
- `docs/ops/merge-batching.md` and `tools/checks/merge-batches.mjs`: ordering the queue into batches of 5 or 10 by priority, with a request built on another after its base. A report-only tool; it starts no check.
