

- 2026-12-04 (warehouse phone layout, no migration, no contract change): the gate log and demand tables scroll sideways on a narrow screen instead of widening the page (`pages/Warehouse.tsx`). Test in `warehouseLoadMore.test.tsx`; notes in `docs/plans/2026-12-03-register-screens-perf.md`.

- 2026-12-04 (phone layout, no migration, no contract change): 44px touch targets for buttons, fields and tabs on coarse pointers (`styles/index.css`); the pinned dashboard filter bar pins from the small breakpoint up only (`pages/Dashboard.tsx`). Test `styles/phoneLayout.test.ts`; notes in `docs/plans/2026-12-03-register-screens-perf.md`.

- 2026-12-04 (supplier returns say when they are cut, no migration, contract 0.15.RMANUM): `GET /warehouse/rma` answers `truncated: true` when there are more than 500 returns (the newest 500 come back); the Supplier returns tab shows the cut note. Test `warehouseLoadMore.test.tsx`; the API logistics test asserts the flag (CI only). No new table, grant or permission.
