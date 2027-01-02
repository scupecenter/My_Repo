## 2026-12-08: intermittent warehouse test (random document number)
**Tests**
- The `warehouse-p7` and `warehouse` tests generated the document number with a random suffix of only two bytes, so the number sometimes repeated (birthday paradox) and creation failed with 409. The suffix is now 6 bytes. Test-only change.
