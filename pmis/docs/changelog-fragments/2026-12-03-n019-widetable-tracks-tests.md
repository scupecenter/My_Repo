## 2026-12-03: Tests pinning the wide table's two columns to table-tool tracks (N-019)
**Changed**
- New tests prove the wide table puts the header and every row on one track template: the # and Site ID columns pinned at fixed offsets, then one track per data column at its minimum width, and each column name on its own grid line. Tests only; no code change, no migration, and no contract change.
