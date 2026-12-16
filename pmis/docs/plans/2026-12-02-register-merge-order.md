# m178 — merge order for the open Register PRs

> Historical snapshot (2026-12-02), restacked 2026-12-16 for the record: this order is superseded as the current merge order by the integration-wave checking/merging now in progress; do not merge from this list without re-running the analysis against live main.

Master-list row m178 (gap item 8). Covers the open PRs touching the register screens (Register.tsx, RegisterViews.tsx and their siblings). The final-review agent is the merge manager; this document is the written order the row asks for.

Snapshot: 2026-12-02, 79 open draft PRs against the live GitHub listing. Ordered so a PR whose branch contains another PR's head comes later (stacked bases first); ties break by PR number. Re-run the analysis before each merge session - the list drifts daily.

## Merge order

1. **#1584** feat: StateChip, one state chip by kind (WH-25)
2. **#1589** WH-2: goods receipt checked against the Procurement order (migration 1484)
3. **#1591** Items 22/4/10: locks overview, QR labels, warehouse bins (draft, off by default, stacked on #1552)
4. **#1596** feat(lists): state kind on list values (1498) — stacks on #1584
5. **#1600** feat(ui): QR labels for register records and warehouse items (WH-4)
6. **#1607** Item 29: recurrence-of link and carry-over of open meeting actions
7. **#1626** WH-22: lock icon in register tables
8. **#1629** SC-1 web: cancel-impact panel and same-Site-ID restore warning (components)
9. **#1646** feat(warehouse): pick list of a delivery document (WH-10, no migration)
10. **#1650** feat(ui): tool record header (WH-4)
11. **#1652** feat(warehouse): bin per store (WH-10, migration 1602)
12. **#1658** Widen comment search to status updates and meetings, and add comments on status updates (WH-29 item B)
13. **#1672** Settings redesign: switch rows on the remaining tabs (rebuild of #1392)
14. **#1673** Settings redesign phase 5: Undo toast and shared banners (rebuild of #1393) — stacks on #1672
15. **#1674** Settings redesign phase 6: grouped sidebar, start page, save bar (rebuild of #1394) — stacks on #1673
16. **#1677** L2: suggested links for empty link fields (re-land)
17. **#1678** Settings redesign: shipped-defaults reader, migration 1624 (re-land of the unique part of #1395) — stacks on #1674
18. **#1679** L7: early conflict warning before save on orders (re-land)
19. **#1681** L1: auto-fill derived fields from a linked record (re-land)
20. **#1695** feat(registers): grid Excel features b1-b4 (re-land) - sort, checklist, totals, scales/databars (migration 1636)
21. **#1699** feat(registers): grid Excel c1+c2 (re-land) - range paste/fill on register grids — stacks on #1695
22. **#1700** feat(registers): grid Excel c3 (re-land) - range fill-down on register grids — stacks on #1699
23. **#1703** feat(registers): L3 link health panel (re-land, migration 1654)
24. **#1711** FINAL-R2 re-land: default auto-read rules (of #1245, migration 1760)
25. **#1712** FINAL-S2 re-land: default auto-fill rule set loaded and ON (of #1263, migration 1761) — stacks on #1711
26. **#1713** MO-4 rollout: risk matrix, table header, register columns and list values on the shared drag layer (R3-13)
27. **#1714** S4 re-land: Automation and links health page (of #1060, migration 1762)
28. **#1722** LH-7 re-land: stored roll-up values (of #983, migration 1764)
29. **#1726** R3-2 rollout: remaining Intl and toLocaleString sites go through lib/format
30. **#1730** feat(web): ui Field and SettingsEmpty, first uses in Settings (DS-12), stacked on #924
31. **#1732** FINAL-C5: offline register entry in Field mode (re-land of #1120)
32. **#1737** LH-9 follow-up re-land on #1720 (R3-24, migration 1720)
33. **#1738** feat(web): ChooserSelect, select metric and first Settings batch (SL-11 selects), stacked on #924
34. **#1740** MO-3: edge-sliding drawers and tab cross-fade (clean re-land of #929)
35. **#1741** E15b: Print / Save as PDF on Warehouse and Approvals (clean re-land of #1108)
36. **#1742** feat(web): SL-11 selects to ChooserSelect, Settings batch 2 (11 selects), stacked on #1738 — stacks on #1738
37. **#1743** SL-11 batch 2: components, ten native selects to ChooserSelect (draft) — stacks on #1738
38. **#1744** feat(web): SL-11 selects to ChooserSelect, Settings batch 3 (8 selects), stacked on #1742 — stacks on #1742
39. **#1746** SL-11 batch 3: assign, invite and snag dialogs, ten native selects to ChooserSelect (draft) — stacks on #1743
40. **#1749** feat(web): DS-12 rollout batch 1, Field on 13 Settings rows, SettingsEmpty on 7 lists, stacked on #1730 — stacks on #1730
41. **#1750** R3-4: table paste limit as a setting (mig 1721)
42. **#1754** R3-4: StandardTable paste range and fill down
43. **#1756** feat(web): DS-11 rollout, floating panels on the dark-mode aware shadow, stacked on #1000
44. **#1759** R3-15: Print / Save as PDF on the data-list pages
45. **#1765** R3-1: field-type library in entity forms (family 1: Manual items, Absence, Announcements)
46. **#1772** LS-1 items 1-4: link health, suggested links, auto-fill, save warnings (re-land of #778, migrations 1773-1776)
47. **#1777** FINAL-H1: finance per order (budget, committed, invoiced, advances) - clean re-land of #1229 own commits
48. **#1783** SL-11 batch 4: access guide, log filters, site admin edit, snag type, ten native selects to ChooserSelect (draft) — stacks on #1746
49. **#1814** LH-7 stored roll-up values (re-land of #983, migration 1675)
50. **#1815** FR-3 semantic link types (re-land of #1222, migration 1676)
51. **#1816** FINAL-R5 link enforcement switch (re-land of #1250, migration 1677)
52. **#1824** UX-6 checklist sub-items from record links (re-land of #1118, migration 1678)
53. **#1826** feat(web): R3-1 family 2, warehouse and logistics form fields use the field-type library — stacks on #1765
54. **#1827** feat(web): R3-1 family 3, company, delay periods, status updates and as-built forms use the field-type library — stacks on #1765
55. **#1829** E15c: Print / Save as PDF on the remaining lists and views
56. **#1830** R3-2: one value formatter (re-land of #897, every raw call converted)
57. **#1832** feat(web): R3-1 family 4, bulk edit, find/replace, freeze, departments and assign dialog use the field-type library — stacks on #1765
58. **#1837** feat(web): R3-1 family 5, messages, daily plan, profile and notification preference fields use the field-type library — stacks on #1765
59. **#1839** feat(web): R3-1 family 6, column dialog and saved view share switch use the field-type library — stacks on #1765
60. **#1841** Rebuild: grid Excel features base (c3) on main
61. **#1842** Rebuild: XL-6 e2 computed columns sort, checklist, totals — stacks on #1841
62. **#1843** Rebuild: XL-7 g1 record groups endpoint — stacks on #1841
63. **#1844** Rebuild: XL-7 g2 row grouping on the register grid — stacks on #1843
64. **#1847** R3-13: unified drag layer (re-land of #1017, risk matrix included)
65. **#1848** R3-13: register calendar date drag (re-land of #1022) — stacks on #1847
66. **#1850** DS-12 slice 1: Field component across Settings raw label blocks
67. **#1853** DS-12 slice 2: Field for the divorced htmlFor labels — stacks on #1850
68. **#1855** Table batch 41: scorecard, audit diff, job runs and deployments on StandardTable
69. **#1856** R3-13: sortable mode (table columns, register columns, list values) — stacks on #1847
70. **#1858** DS-12 slice 3: OptionRow/OptionChip/OptionGroup for the Settings option rows — stacks on #1853
71. **#1859** DS-12 close: OptionCard for the brand picker, accessible logo upload — stacks on #1858
72. **#1860** Table batch 42: export schedules on StandardTable — stacks on #1855
73. **#1861** Rebuild: Select-to-Chooser base (e3) on main
74. **#1862** Rebuild: LI-2 Select-to-Chooser rollout part 1 — stacks on #1861
75. **#1863** Rebuild: Settings UI phase 6 layout base on main
76. **#1865** Rebuild: UX-9 shipped-defaults endpoint, non-default dot and chip — stacks on #1863
77. **#1866** Rebuild: PIN-5 Settings pages pinned into Favourites — stacks on #1863
78. **#1868** Table batch 43: register state and register links panels on StandardTable — stacks on #1860
79. **#1878** MO-6 follow-up: fixed-duration sweep onto the motion role tokens

## Conflicts

Shared core files (i18n, HANDOVER, changelog fragments, openapi.yaml and schema.d.ts collide on almost every PR and are resolved mechanically, so they are not listed):

- `README.md`: #1695, #1699, #1700, #1714, #1732, #1741, #1759, #1829, #1841, #1842, #1843, #1844, #1848, #1866
- `pmis/README_AR.md`: #1740, #1754, #1855, #1860, #1868, #1878
- `pmis/apps/api/prisma/migrations/0921_entity_kinds/migration.sql`: #1722, #1737
- `pmis/apps/api/prisma/migrations/0925_print_options/migration.sql`: #1741, #1759, #1829
- `pmis/apps/api/prisma/migrations/0996_card_mode_defaults/migration.sql`: #1754, #1855, #1860, #1868
- `pmis/apps/api/prisma/migrations/1373_grid_menus/migration.sql`: #1841, #1842, #1843, #1844
- `pmis/apps/api/prisma/migrations/1390_confirmation_prefs/migration.sql`: #1863, #1865, #1866
- `pmis/apps/api/prisma/migrations/1470_entity_locks_site_document/migration.sql`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/prisma/migrations/1471_document_text_ocr/migration.sql`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/prisma/migrations/1490_locks_overview/migration.sql`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/prisma/migrations/1491_warehouse_item_bins/migration.sql`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/prisma/migrations/1497_warehouse_valuation/migration.sql`: #1646, #1652
- `pmis/apps/api/prisma/migrations/1510_warehouse_lots/migration.sql`: #1646, #1652
- `pmis/apps/api/prisma/migrations/1519_ui_qr_labels/migration.sql`: #1600, #1650
- `pmis/apps/api/prisma/migrations/1540_wh_stores/migration.sql`: #1646, #1652
- `pmis/apps/api/prisma/migrations/1594_wh_store_stock/migration.sql`: #1646, #1652
- `pmis/apps/api/prisma/migrations/1623_confirmation_prefs/migration.sql`: #1672, #1673, #1674, #1678
- `pmis/apps/api/prisma/migrations/1627_link_derive/migration.sql`: #1681, #1711, #1712
- `pmis/apps/api/prisma/migrations/1650_grid_menus/migration.sql`: #1695, #1699, #1700
- `pmis/apps/api/prisma/migrations/1654_link_health/migration.sql`: #1703, #1714
- `pmis/apps/api/prisma/migrations/1671_entity_kinds/migration.sql`: #1814, #1815, #1816, #1824
- `pmis/apps/api/prisma/migrations/1672_record_links/migration.sql`: #1814, #1815, #1816, #1824
- `pmis/apps/api/prisma/migrations/1760_auto_read_rule_seeds/migration.sql`: #1711, #1712
- `pmis/apps/api/prisma/migrations/1763_record_links/migration.sql`: #1722, #1737
- `pmis/apps/api/src/app.module.ts`: #1589, #1591, #1600, #1607, #1626, #1646, #1650, #1652, #1658, #1678, #1681, #1711, #1712, #1714, #1722, #1732, #1737, #1750, #1772, #1777, #1814, #1815, #1816, #1824, #1865
- `pmis/apps/api/src/dashboard/warehouse-stock-card.controller.ts`: #1646, #1652
- `pmis/apps/api/src/documents/document-text.controller.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/documents/document-text.service.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/documents/ocr.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/entity-locks/entity-locks.controller.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/entity-locks/entity-locks.service.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/jobs/jobs.service.ts`: #1722, #1814
- `pmis/apps/api/src/registers/link-derive.controller.ts`: #1681, #1711, #1712, #1772
- `pmis/apps/api/src/registers/link-derive.schema.ts`: #1681, #1711, #1712, #1772
- `pmis/apps/api/src/registers/link-derive.service.ts`: #1681, #1711, #1712, #1772
- `pmis/apps/api/src/registers/p4c.controller.ts`: #1589, #1677, #1679, #1681, #1703, #1711, #1712, #1714, #1772
- `pmis/apps/api/src/registers/p4c.service.ts`: #1589, #1677, #1679, #1681, #1703, #1711, #1712, #1714, #1772
- `pmis/apps/api/src/registers/registers.controller.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/api/src/registers/registers.service.ts`: #1596, #1607, #1695, #1699, #1700, #1722, #1814, #1841, #1842, #1843, #1844
- `pmis/apps/api/src/relations/entity-kinds.controller.ts`: #1722, #1737, #1814, #1815, #1816, #1824
- `pmis/apps/api/src/relations/entity-kinds.service.ts`: #1722, #1737, #1814, #1815, #1816, #1824
- `pmis/apps/api/src/relations/link-types.controller.ts`: #1722, #1737, #1814, #1815, #1816, #1824
- `pmis/apps/api/src/relations/link-types.service.ts`: #1722, #1737, #1814, #1815, #1816, #1824
- `pmis/apps/api/src/relations/rollups.controller.ts`: #1722, #1814
- `pmis/apps/api/src/relations/rollups.service.ts`: #1722, #1814
- `pmis/apps/api/src/search/search.service.ts`: #1591, #1600, #1626, #1646, #1650, #1652, #1658
- `pmis/apps/api/src/settings/entity-lock-settings.controller.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/settings/entity-lock-settings.service.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/settings/settings-defaults.controller.ts`: #1678, #1865
- `pmis/apps/api/src/settings/settings-defaults.service.ts`: #1678, #1865
- `pmis/apps/api/src/settings/ui-prefs.ts`: #1672, #1673, #1674, #1678, #1863, #1865, #1866, #1878
- `pmis/apps/api/src/views/saved-views.service.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/api/src/warehouse/valuation.ts`: #1646, #1652
- `pmis/apps/api/src/warehouse/warehouse-bins.controller.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/warehouse/warehouse-bins.service.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/warehouse/warehouse-config.service.ts`: #1591, #1600, #1646, #1650, #1652
- `pmis/apps/api/src/warehouse/warehouse-lots.controller.ts`: #1646, #1652
- `pmis/apps/api/src/warehouse/warehouse-lots.service.ts`: #1646, #1652
- `pmis/apps/api/src/warehouse/warehouse.controller.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/warehouse/warehouse.service.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/test/auto-read-seeds.test.ts`: #1711, #1712
- `pmis/apps/api/test/entity-kinds.test.ts`: #1722, #1737, #1814, #1815, #1816, #1824
- `pmis/apps/api/test/entity-locks-site-document.test.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/test/ocr.test.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/test/record-links.test.ts`: #1722, #1737, #1814, #1815, #1816, #1824
- `pmis/apps/api/test/register-column-values.test.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/api/test/register-links.test.ts`: #1677, #1679, #1681, #1703, #1711, #1712, #1714, #1772
- `pmis/apps/api/test/register-record-groups.test.ts`: #1843, #1844
- `pmis/apps/api/test/register-record-totals.test.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/api/test/register-records-sort.test.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/api/test/rollups.test.ts`: #1722, #1814
- `pmis/apps/api/test/settings-defaults.test.ts`: #1678, #1865
- `pmis/apps/api/test/ui-features.test.ts`: #1600, #1650, #1732, #1741, #1754, #1759, #1777, #1824, #1829, #1855, #1860, #1868
- `pmis/apps/api/test/ui-identity.test.ts`: #1672, #1673, #1674, #1678, #1863, #1865, #1866, #1878
- `pmis/apps/api/test/view-format-rules-schema.test.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/api/test/warehouse-bins.test.ts`: #1591, #1600, #1646, #1650, #1652
- `pmis/apps/api/test/warehouse-logistics.test.ts`: #1646, #1652
- `pmis/apps/api/test/warehouse-lots-unit.test.ts`: #1646, #1652
- `pmis/apps/api/test/warehouse-valuation.test.ts`: #1646, #1652
- `pmis/apps/api/vitest.local.mts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/e2e/print-view.spec.ts`: #1741, #1759, #1829
- `pmis/apps/web/e2e/register-grid-checklist.spec.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/e2e/register-grid-range-copy.spec.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/e2e/register-grid-range-fill.spec.ts`: #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/e2e/register-grid-range-paste.spec.ts`: #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/e2e/register-grid-sort.spec.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/e2e/register-grid-totals.spec.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/e2e/register-grid-visual-rules.spec.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/eslint.config.js`: #1861, #1862
- `pmis/apps/web/src/api/documentSearchIndex.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/api/entityKinds.ts`: #1722, #1737, #1814, #1815, #1816, #1824
- `pmis/apps/web/src/api/entityLockSettings.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/api/entityLocks.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/api/linkTypes.ts`: #1722, #1737, #1814, #1815, #1816, #1824
- `pmis/apps/web/src/api/p4c.ts`: #1677, #1679, #1703, #1714, #1772
- `pmis/apps/web/src/api/pasteLimit.ts`: #1750, #1754
- `pmis/apps/web/src/api/qrLabels.ts`: #1600, #1650
- `pmis/apps/web/src/api/registerLinks.ts`: #1681, #1711, #1712, #1772, #1816
- `pmis/apps/web/src/api/registers.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/api/rollups.ts`: #1722, #1814
- `pmis/apps/web/src/api/saveWarnings.test.tsx`: #1679, #1772
- `pmis/apps/web/src/api/settings.ts`: #1646, #1652
- `pmis/apps/web/src/api/settingsDefaults.ts`: #1678, #1865
- `pmis/apps/web/src/api/types.ts`: #1646, #1652, #1732
- `pmis/apps/web/src/api/uiFeatures.ts`: #1600, #1650, #1695, #1699, #1700, #1732, #1741, #1754, #1759, #1777, #1824, #1829, #1841, #1842, #1843, #1844, #1855, #1860, #1868
- `pmis/apps/web/src/api/uiGridMenus.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/api/warehouse.ts`: #1646, #1652
- `pmis/apps/web/src/api/warehouseBins.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/api/warehouseLogistics.ts`: #1591, #1600, #1646, #1650, #1652
- `pmis/apps/web/src/api/warehouseStores.ts`: #1646, #1652
- `pmis/apps/web/src/components/AccessGuide.tsx`: #1783, #1861, #1862
- `pmis/apps/web/src/components/AdminApproveDialog.tsx`: #1740, #1878
- `pmis/apps/web/src/components/AdminTaskOverride.tsx`: #1743, #1746, #1783, #1861, #1862
- `pmis/apps/web/src/components/AnnouncementPopup.tsx`: #1740, #1878
- `pmis/apps/web/src/components/AssignDialog.tsx`: #1746, #1783, #1832, #1861, #1862
- `pmis/apps/web/src/components/AssignmentPanels.tsx`: #1861, #1862
- `pmis/apps/web/src/components/BatchReview.tsx`: #1726, #1743, #1746, #1783, #1861, #1862
- `pmis/apps/web/src/components/Board.tsx`: #1713, #1847, #1848, #1856
- `pmis/apps/web/src/components/BulkSetFieldDialog.tsx`: #1740, #1861, #1862, #1878
- `pmis/apps/web/src/components/CalendarFeedSection.tsx`: #1726, #1830
- `pmis/apps/web/src/components/CalendarGrid.tsx`: #1713, #1726, #1830, #1847, #1848, #1856
- `pmis/apps/web/src/components/CardModesEditor.tsx`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/components/ChangedBadge.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/ChartView.tsx`: #1726, #1830
- `pmis/apps/web/src/components/ColumnChecklist.tsx`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/components/ColumnDialog.tsx`: #1839, #1861, #1862
- `pmis/apps/web/src/components/Combobox.tsx`: #1730, #1738, #1740, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1878
- `pmis/apps/web/src/components/CommandPalette.tsx`: #1740, #1756, #1878
- `pmis/apps/web/src/components/CompanyContactsDocuments.tsx`: #1827, #1861, #1862
- `pmis/apps/web/src/components/CompanyOnboarding.tsx`: #1743, #1746, #1783, #1861, #1862
- `pmis/apps/web/src/components/ConfirmationsCard.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/CountdownConfirm.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/DashboardShare.tsx`: #1726, #1743, #1746, #1783, #1830, #1861, #1862
- `pmis/apps/web/src/components/DelayPeriods.tsx`: #1743, #1746, #1783, #1827, #1861, #1862
- `pmis/apps/web/src/components/DocSlots.tsx`: #1591, #1600, #1626, #1646, #1650, #1652, #1740, #1861, #1862, #1878
- `pmis/apps/web/src/components/DocumentsGrid.tsx`: #1861, #1862
- `pmis/apps/web/src/components/DraftBar.tsx`: #1726, #1830
- `pmis/apps/web/src/components/DrawerFrame.tsx`: #1740, #1756, #1878
- `pmis/apps/web/src/components/EnrolCodeDialog.tsx`: #1740, #1878
- `pmis/apps/web/src/components/EntityForm.test.tsx`: #1765, #1826, #1827, #1832, #1837, #1839
- `pmis/apps/web/src/components/EntityForm.tsx`: #1765, #1826, #1827, #1832, #1837, #1839
- `pmis/apps/web/src/components/EntityLocks.tsx`: #1591, #1600, #1626, #1646, #1650, #1652, #1743, #1746, #1783, #1861, #1862
- `pmis/apps/web/src/components/EntityQr.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/components/ExportDialog.tsx`: #1740, #1878
- `pmis/apps/web/src/components/ExportLog.tsx`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/components/FieldValue.tsx`: #1596, #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/components/FilterBuilder.tsx`: #1861, #1862
- `pmis/apps/web/src/components/FindReplaceDialog.tsx`: #1832, #1861, #1862
- `pmis/apps/web/src/components/FormDialog.tsx`: #1740, #1878
- `pmis/apps/web/src/components/FormatRulesEditor.tsx`: #1695, #1699, #1700, #1841, #1842, #1843, #1844, #1861, #1862
- `pmis/apps/web/src/components/HistoryDialog.tsx`: #1726, #1830
- `pmis/apps/web/src/components/InfoBanner.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/InlineCell.tsx`: #1861, #1862
- `pmis/apps/web/src/components/InvitationsTab.tsx`: #1861, #1862
- `pmis/apps/web/src/components/InviteDialog.tsx`: #1746, #1783, #1861, #1862
- `pmis/apps/web/src/components/ItemBins.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/components/LabelPicker.tsx`: #1673, #1674, #1678, #1756, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/components/LayoutPanel.tsx`: #1695, #1699, #1700, #1740, #1756, #1841, #1842, #1843, #1844, #1878
- `pmis/apps/web/src/components/MediaViewer.tsx`: #1726, #1740, #1830, #1878
- `pmis/apps/web/src/components/NavLayoutEditor.tsx`: #1861, #1862
- `pmis/apps/web/src/components/NotificationPanel.tsx`: #1740, #1756, #1878
- `pmis/apps/web/src/components/NotificationPrefsSection.tsx`: #1726, #1837
- `pmis/apps/web/src/components/OrgDialog.tsx`: #1861, #1862
- `pmis/apps/web/src/components/P4cPanels.tsx`: #1677, #1765, #1772, #1826, #1827, #1832, #1837, #1839, #1861, #1862
- `pmis/apps/web/src/components/PageHeader.tsx`: #1740, #1756, #1759, #1829, #1878
- `pmis/apps/web/src/components/PeoplePicker.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/components/PhoneCards.tsx`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/components/PhotoField.tsx`: #1861, #1862
- `pmis/apps/web/src/components/PlainInput.test.tsx`: #1765, #1826, #1827, #1832, #1837, #1839
- `pmis/apps/web/src/components/PrintAction.tsx`: #1741, #1759, #1829
- `pmis/apps/web/src/components/PrintSheet.tsx`: #1726, #1830
- `pmis/apps/web/src/components/QuickTour.tsx`: #1740, #1878
- `pmis/apps/web/src/components/RecordDocuments.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/components/RecordTemplateBar.tsx`: #1743, #1746, #1783, #1861, #1862
- `pmis/apps/web/src/components/RegisterDrawer.tsx`: #1589, #1600, #1607, #1629, #1650, #1658, #1677, #1679, #1681, #1711, #1712, #1722, #1737, #1741, #1759, #1772, #1777, #1814, #1824, #1829, #1830, #1861, #1862
- `pmis/apps/web/src/components/RegisterFieldTypes.tsx`: #1861, #1862
- `pmis/apps/web/src/components/RegisterFields.tsx`: #1765, #1826, #1827, #1832, #1837, #1839, #1861, #1862
- `pmis/apps/web/src/components/RegisterQuickPreview.tsx`: #1740, #1878
- `pmis/apps/web/src/components/RegisterRiskMatrix.test.tsx`: #1713, #1847, #1848, #1856
- `pmis/apps/web/src/components/RegisterRiskMatrix.tsx`: #1713, #1847, #1848, #1856
- `pmis/apps/web/src/components/RegisterViews.tsx`: #1584, #1596, #1713, #1726, #1750, #1830, #1847, #1848, #1856
- `pmis/apps/web/src/components/RejectDialog.tsx`: #1740, #1878
- `pmis/apps/web/src/components/ResetResultDialog.tsx`: #1740, #1756, #1878
- `pmis/apps/web/src/components/RollupValues.test.tsx`: #1722, #1814
- `pmis/apps/web/src/components/RollupValues.tsx`: #1722, #1814
- `pmis/apps/web/src/components/SaveBar.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/SavedViews.tsx`: #1839, #1861, #1862
- `pmis/apps/web/src/components/Select.test.tsx`: #1861, #1862
- `pmis/apps/web/src/components/Select.tsx`: #1861, #1862
- `pmis/apps/web/src/components/Shell.tsx`: #1740, #1878
- `pmis/apps/web/src/components/ShortcutsHelp.tsx`: #1740, #1878
- `pmis/apps/web/src/components/Sidebar.tsx`: #1756, #1866
- `pmis/apps/web/src/components/SiteActivity.tsx`: #1726, #1830
- `pmis/apps/web/src/components/SiteAdminEdit.tsx`: #1783, #1861, #1862
- `pmis/apps/web/src/components/SiteDispatch.tsx`: #1726, #1830
- `pmis/apps/web/src/components/SiteDocuments.tsx`: #1861, #1862
- `pmis/apps/web/src/components/SiteGateField.tsx`: #1861, #1862
- `pmis/apps/web/src/components/SiteIdentity.tsx`: #1743, #1746, #1783, #1861, #1862
- `pmis/apps/web/src/components/SiteMap.tsx`: #1740, #1878
- `pmis/apps/web/src/components/SiteMasterGrid.tsx`: #1726, #1756, #1830
- `pmis/apps/web/src/components/SiteQr.tsx`: #1591, #1600, #1626, #1646, #1650, #1652, #1740, #1878
- `pmis/apps/web/src/components/SiteSnags.tsx`: #1746, #1783, #1824, #1829, #1861, #1862
- `pmis/apps/web/src/components/SiteTaskField.tsx`: #1861, #1862
- `pmis/apps/web/src/components/SitesBoard.tsx`: #1713, #1847, #1848, #1856
- `pmis/apps/web/src/components/SitesBulkEdit.tsx`: #1740, #1743, #1746, #1783, #1832, #1861, #1862, #1878
- `pmis/apps/web/src/components/SplitNewButton.tsx`: #1740, #1878
- `pmis/apps/web/src/components/StageTimes.tsx`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/components/StandardTable.edit.test.tsx`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/components/StandardTable.tsx`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/components/StepUp.tsx`: #1740, #1878
- `pmis/apps/web/src/components/SwitchRow.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/TableKit.tsx`: #1584, #1596, #1695, #1699, #1700, #1713, #1740, #1754, #1756, #1841, #1842, #1843, #1844, #1855, #1856, #1860, #1868, #1878
- `pmis/apps/web/src/components/TableStandard.tsx`: #1740, #1756, #1878
- `pmis/apps/web/src/components/TaskDrawer.tsx`: #1591, #1600, #1629, #1646, #1650, #1652, #1741, #1759, #1815, #1829
- `pmis/apps/web/src/components/TaskGrid.tsx`: #1629, #1740, #1741, #1759, #1829, #1861, #1862, #1878
- `pmis/apps/web/src/components/TaskRegisterFields.tsx`: #1861, #1862
- `pmis/apps/web/src/components/TasksBoard.tsx`: #1713, #1847, #1848, #1856, #1861, #1862
- `pmis/apps/web/src/components/TempPassword.tsx`: #1740, #1878
- `pmis/apps/web/src/components/TemplateChanges.tsx`: #1740, #1878
- `pmis/apps/web/src/components/TemplateExportMenu.tsx`: #1740, #1756, #1878
- `pmis/apps/web/src/components/TemplateUploadDialog.tsx`: #1740, #1878
- `pmis/apps/web/src/components/Tip.tsx`: #1740, #1878
- `pmis/apps/web/src/components/Toast.tsx`: #1672, #1673, #1674, #1678, #1740, #1863, #1865, #1866, #1878
- `pmis/apps/web/src/components/Toggle.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/UnifiedFilter.tsx`: #1740, #1756, #1861, #1862, #1878
- `pmis/apps/web/src/components/WideTable.tsx`: #1750, #1861, #1862
- `pmis/apps/web/src/components/calendarGrid.test.tsx`: #1713, #1847, #1848, #1856
- `pmis/apps/web/src/components/cardScreens.test.ts`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/components/confirmationsCard.test.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/dnd/Dnd.test.tsx`: #1713, #1847, #1848, #1856
- `pmis/apps/web/src/components/dnd/Dnd.tsx`: #1713, #1847, #1848, #1856
- `pmis/apps/web/src/components/fieldTypeLibrary.tsx`: #1765, #1826, #1827, #1832, #1837, #1839
- `pmis/apps/web/src/components/logs/FieldHistory.tsx`: #1740, #1756, #1878
- `pmis/apps/web/src/components/logs/LogFilters.tsx`: #1783, #1861, #1862
- `pmis/apps/web/src/components/phoneCards.test.tsx`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/components/recordLinkSelect.test.tsx`: #1677, #1772
- `pmis/apps/web/src/components/settingsUi.test.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/switchRow.test.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/ui/Badge.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/components/ui/Button.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/components/ui/Chooser.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/components/ui/ChooserSelect.tsx`: #1738, #1742, #1743, #1744, #1746, #1783, #1862
- `pmis/apps/web/src/components/ui/Field.tsx`: #1730, #1749, #1850, #1853, #1858, #1859
- `pmis/apps/web/src/components/ui/Input.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/components/ui/OptionRow.tsx`: #1858, #1859
- `pmis/apps/web/src/components/ui/SettingsEmpty.tsx`: #1730, #1749
- `pmis/apps/web/src/components/ui/StatusChip.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/components/ui/Switch.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/components/ui/Toolbar.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/components/ui/chooser.test.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/components/ui/chooserSelect.test.tsx`: #1738, #1742, #1743, #1744, #1746, #1783, #1862
- `pmis/apps/web/src/components/ui/field.test.tsx`: #1730, #1749, #1850, #1853, #1858, #1859
- `pmis/apps/web/src/components/ui/index.ts`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/components/ui/optionrow.test.tsx`: #1858, #1859
- `pmis/apps/web/src/components/ui/stage2.test.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/components/ui/ui.test.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/lib/appearance.test.ts`: #1672, #1673, #1674, #1678, #1863, #1865, #1866, #1878
- `pmis/apps/web/src/lib/appearance.ts`: #1672, #1673, #1674, #1678, #1863, #1865, #1866, #1878
- `pmis/apps/web/src/lib/condFormat.test.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/lib/condFormat.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/lib/confirmPrefs.ts`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/lib/controlChanges.ts`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/lib/format.test.ts`: #1726, #1830
- `pmis/apps/web/src/lib/format.ts`: #1726, #1830
- `pmis/apps/web/src/lib/printPage.test.ts`: #1741, #1759, #1829
- `pmis/apps/web/src/lib/printPage.ts`: #1741, #1759, #1829
- `pmis/apps/web/src/lib/rangeClip.test.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/lib/rangeClip.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/lib/rangePaste.test.ts`: #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/lib/rangePaste.ts`: #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/lib/registerChecklist.test.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/lib/registerChecklist.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/lib/registerSort.test.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/lib/registerSort.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/lib/registerTotals.test.ts`: #1842, #1843, #1844
- `pmis/apps/web/src/lib/registerTotals.ts`: #1842, #1843, #1844
- `pmis/apps/web/src/lib/selectMetric.test.ts`: #1738, #1742, #1743, #1744, #1746, #1783
- `pmis/apps/web/src/lib/settingsStars.ts`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/lib/stateKind.test.ts`: #1584, #1596
- `pmis/apps/web/src/lib/stateKind.ts`: #1584, #1596
- `pmis/apps/web/src/lib/tablePaste.test.ts`: #1750, #1754
- `pmis/apps/web/src/lib/tablePaste.ts`: #1750, #1754
- `pmis/apps/web/src/lib/tablePrefs.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/lib/unsavedGuard.tsx`: #1674, #1678, #1740, #1863, #1865, #1866, #1878
- `pmis/apps/web/src/mocks/db.ts`: #1629, #1732
- `pmis/apps/web/src/mocks/handlers.p4c.ts`: #1589, #1677, #1679, #1681, #1703, #1711, #1712, #1714, #1772
- `pmis/apps/web/src/mocks/handlers.registerLinks.ts`: #1681, #1711, #1712, #1714, #1772, #1816
- `pmis/apps/web/src/mocks/handlers.registers.ts`: #1695, #1699, #1700, #1777, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/mocks/handlers.settings.ts`: #1589, #1600, #1607, #1646, #1650, #1652, #1658, #1678, #1695, #1699, #1700, #1722, #1732, #1737, #1741, #1750, #1754, #1759, #1777, #1814, #1815, #1816, #1824, #1829, #1841, #1842, #1843, #1844, #1855, #1860, #1865, #1868
- `pmis/apps/web/src/mocks/handlers.views.ts`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/mocks/handlers.warehouse.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/mocks/realApi.ts`: #1589, #1591, #1600, #1607, #1626, #1646, #1650, #1652, #1658, #1677, #1678, #1679, #1681, #1703, #1711, #1712, #1714, #1722, #1732, #1737, #1750, #1754, #1772, #1777, #1814, #1815, #1816, #1824, #1865
- `pmis/apps/web/src/pages/Absence.tsx`: #1765, #1826, #1827, #1832, #1837, #1839, #1861, #1862
- `pmis/apps/web/src/pages/AnnouncementResults.tsx`: #1754, #1759, #1855, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/Announcements.tsx`: #1754, #1759, #1765, #1826, #1827, #1832, #1837, #1839, #1855, #1860, #1868
- `pmis/apps/web/src/pages/Approvals.tsx`: #1741, #1759, #1829, #1861, #1862
- `pmis/apps/web/src/pages/AsBuiltItems.tsx`: #1754, #1759, #1827, #1855, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/Assignments.tsx`: #1759, #1832, #1861, #1862
- `pmis/apps/web/src/pages/CompaniesOnboarding.tsx`: #1759, #1855, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/CompanyRecords.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/pages/ContractorPerformance.tsx`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/pages/ContractorsReports.tsx`: #1754, #1759, #1855, #1860, #1868
- `pmis/apps/web/src/pages/DailyPlan.tsx`: #1658, #1741, #1759, #1829, #1837, #1861, #1862
- `pmis/apps/web/src/pages/Dashboard.tsx`: #1756, #1829, #1861, #1862
- `pmis/apps/web/src/pages/Delegation.tsx`: #1759, #1861, #1862
- `pmis/apps/web/src/pages/Departments.tsx`: #1754, #1759, #1832, #1855, #1860, #1868
- `pmis/apps/web/src/pages/Field.tsx`: #1726, #1732, #1830, #1861, #1862
- `pmis/apps/web/src/pages/FinanceHub.tsx`: #1726, #1777
- `pmis/apps/web/src/pages/Inbox.tsx`: #1740, #1832, #1861, #1862, #1878
- `pmis/apps/web/src/pages/ManualItems.tsx`: #1759, #1765, #1826, #1827, #1832, #1837, #1839, #1855, #1860, #1868
- `pmis/apps/web/src/pages/Matrix.tsx`: #1740, #1759, #1861, #1862, #1878
- `pmis/apps/web/src/pages/Messages.tsx`: #1837, #1861, #1862
- `pmis/apps/web/src/pages/MyLabels.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/MyWork.tsx`: #1629, #1754, #1829, #1855, #1860, #1868
- `pmis/apps/web/src/pages/NewSite.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/OnlineNow.tsx`: #1759, #1861, #1862
- `pmis/apps/web/src/pages/Profile.tsx`: #1672, #1673, #1674, #1678, #1837, #1861, #1862, #1863, #1865, #1866, #1878
- `pmis/apps/web/src/pages/Profiles.tsx`: #1759, #1861, #1862
- `pmis/apps/web/src/pages/Reconciliation.tsx`: #1673, #1674, #1678, #1726, #1740, #1754, #1759, #1830, #1855, #1860, #1861, #1862, #1863, #1865, #1866, #1868, #1878
- `pmis/apps/web/src/pages/Register.tsx`: #1591, #1600, #1626, #1646, #1650, #1652, #1658, #1695, #1699, #1700, #1726, #1740, #1741, #1754, #1759, #1815, #1829, #1830, #1841, #1842, #1843, #1844, #1848, #1855, #1860, #1861, #1862, #1868, #1878
- `pmis/apps/web/src/pages/Roles.tsx`: #1740, #1759, #1861, #1862, #1878
- `pmis/apps/web/src/pages/SecurityLog.tsx`: #1759, #1829, #1861, #1862
- `pmis/apps/web/src/pages/Site.tsx`: #1591, #1600, #1626, #1646, #1650, #1652, #1756, #1829
- `pmis/apps/web/src/pages/Sites.tsx`: #1741, #1754, #1759, #1829, #1832, #1855, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/StatusUpdates.tsx`: #1658, #1827, #1861, #1862
- `pmis/apps/web/src/pages/TemplateMapping.tsx`: #1740, #1759, #1855, #1860, #1861, #1862, #1868, #1878
- `pmis/apps/web/src/pages/Templates.tsx`: #1759, #1829, #1861, #1862
- `pmis/apps/web/src/pages/UserDetail.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/Users.tsx`: #1759, #1861, #1862
- `pmis/apps/web/src/pages/Warehouse.tsx`: #1591, #1600, #1626, #1646, #1650, #1652, #1726, #1741, #1759, #1826, #1829, #1830, #1861, #1862
- `pmis/apps/web/src/pages/WarehouseLogistics.tsx`: #1591, #1600, #1646, #1650, #1652, #1726, #1759, #1826, #1830, #1855, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/WarehouseStores.tsx`: #1646, #1652
- `pmis/apps/web/src/pages/Workload.tsx`: #1759, #1861, #1862
- `pmis/apps/web/src/pages/contractorPerformance.test.tsx`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/pages/dailyPlan.test.tsx`: #1742, #1744
- `pmis/apps/web/src/pages/dailyPlanLocks.test.tsx`: #1743, #1746, #1783
- `pmis/apps/web/src/pages/dashboardOwnerAnswers.test.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/dashboardP2.test.tsx`: #1743, #1746, #1777, #1783
- `pmis/apps/web/src/pages/dashboardPeriod.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/dashboardQuickFilters.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/dashboardScorecard.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/dashboardStock.tsx`: #1646, #1652
- `pmis/apps/web/src/pages/docsRegistersSnags.test.tsx`: #1746, #1783
- `pmis/apps/web/src/pages/documentSearchIndex.test.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/pages/entityLockSettings.test.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/pages/entityLocks.test.tsx`: #1743, #1746, #1783
- `pmis/apps/web/src/pages/entityQr.test.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/pages/exportSchedules.test.tsx`: #1658, #1744, #1860, #1868
- `pmis/apps/web/src/pages/gecolHlcCounts.test.tsx`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/pages/interfaceSettings.test.tsx`: #1741, #1759, #1829
- `pmis/apps/web/src/pages/invitations.test.tsx`: #1746, #1783
- `pmis/apps/web/src/pages/kanbanBoards.test.tsx`: #1713, #1847, #1848, #1856
- `pmis/apps/web/src/pages/labels.test.tsx`: #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/library.test.tsx`: #1591, #1600, #1646, #1650, #1652
- `pmis/apps/web/src/pages/library/Archive.tsx`: #1584, #1591, #1596, #1600, #1626, #1646, #1650, #1652, #1740, #1829, #1878
- `pmis/apps/web/src/pages/library/Forms.tsx`: #1740, #1759, #1855, #1860, #1868, #1878
- `pmis/apps/web/src/pages/library/Media.tsx`: #1726, #1829, #1830, #1861, #1862
- `pmis/apps/web/src/pages/library/MediaCompare.tsx`: #1740, #1878
- `pmis/apps/web/src/pages/localSignIn.test.tsx`: #1591, #1600, #1607, #1626, #1646, #1650, #1652, #1658, #1677, #1679, #1681, #1703, #1711, #1712, #1714, #1722, #1732, #1737, #1772, #1777, #1814, #1815, #1816, #1824, #1841, #1842, #1843, #1844, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/logs/ActivityReport.tsx`: #1754, #1759, #1855, #1860, #1868
- `pmis/apps/web/src/pages/logs/AuditLog.tsx`: #1759, #1829, #1855, #1860, #1868
- `pmis/apps/web/src/pages/logs/JobRuns.tsx`: #1759, #1855, #1860, #1868
- `pmis/apps/web/src/pages/logs/MailDelivery.tsx`: #1754, #1759, #1855, #1860, #1868
- `pmis/apps/web/src/pages/logs/OnlineSessions.tsx`: #1754, #1759, #1855, #1860, #1868
- `pmis/apps/web/src/pages/logs/SystemLog.tsx`: #1829, #1861, #1862
- `pmis/apps/web/src/pages/matrixCoverage.test.tsx`: #1754, #1855, #1860, #1862, #1868
- `pmis/apps/web/src/pages/messagesAnnouncements.test.tsx`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/pages/p4c.test.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/p6DocsSnags.test.tsx`: #1746, #1783
- `pmis/apps/web/src/pages/peopleRealShapes.test.tsx`: #1746, #1783
- `pmis/apps/web/src/pages/phase3a.test.tsx`: #1746, #1783
- `pmis/apps/web/src/pages/phase4b.test.tsx`: #1591, #1600, #1646, #1650, #1652, #1658
- `pmis/apps/web/src/pages/printRecords.test.tsx`: #1741, #1759, #1829
- `pmis/apps/web/src/pages/printWarehouseApprovals.test.tsx`: #1741, #1759, #1829
- `pmis/apps/web/src/pages/recycleBin.test.tsx`: #1658, #1862
- `pmis/apps/web/src/pages/registerBoardTraits.test.tsx`: #1713, #1847, #1848, #1856
- `pmis/apps/web/src/pages/registerColumns.test.tsx`: #1713, #1856
- `pmis/apps/web/src/pages/settings/AlertRules.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/AlertSettings.tsx`: #1674, #1678, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/ArchiveSettings.tsx`: #1674, #1678, #1850, #1853, #1858, #1859, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/Calendar.tsx`: #1672, #1673, #1674, #1678, #1726, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1830, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/CommentThreadsSettings.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/CompanyDocumentTypes.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1754, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/CompanyOnboardingItems.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/CompanyScoreSettings.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/ConfigChanges.tsx`: #1730, #1749, #1853, #1858, #1859
- `pmis/apps/web/src/pages/settings/ContractorPerfThresholds.tsx`: #1674, #1678, #1850, #1853, #1858, #1859, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/ContractorRules.tsx`: #1674, #1678, #1850, #1853, #1858, #1859, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/CurveSource.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/CustomRegisters.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/DailyPlanSettings.tsx`: #1658, #1674, #1678, #1742, #1744, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DashDefaultFilterSettings.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DashEmptyStateSettings.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DashNumberFormatSettings.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DashboardSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/DataHubSettings.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DataQuality.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DataReset.tsx`: #1726, #1830, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/DeriveRules.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DisplaySettings.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DocumentLibrary.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/DocumentMarksSettings.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DocumentSearchIndex.tsx`: #1591, #1600, #1626, #1646, #1650, #1652, #1726, #1830
- `pmis/apps/web/src/pages/settings/DuplicateRows.tsx`: #1674, #1678, #1742, #1744, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/EntityKindsSettings.tsx`: #1722, #1737, #1814, #1815, #1816, #1824
- `pmis/apps/web/src/pages/settings/EntityLockSettings.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/pages/settings/ExportSchedules.tsx`: #1658, #1726, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1830, #1850, #1853, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/FieldPwaSettings.test.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/FieldPwaSettings.tsx`: #1672, #1673, #1674, #1678, #1730, #1732, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/FinanceHubSettings.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1777, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/FinanceReadersPanel.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/ForecastMethod.tsx`: #1674, #1678, #1749, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/ForecastWindow.tsx`: #1674, #1678, #1730, #1749, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/FormTemplates.tsx`: #1740, #1749, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868, #1878
- `pmis/apps/web/src/pages/settings/GecolHlcCounts.tsx`: #1726, #1754, #1830, #1855, #1860, #1868
- `pmis/apps/web/src/pages/settings/GecolOrderWarnings.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/GoalsSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/GridMenusSettings.test.tsx`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/pages/settings/GridMenusSettings.tsx`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/apps/web/src/pages/settings/HealthBands.tsx`: #1674, #1678, #1749, #1850, #1853, #1858, #1859, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/HistoricalWaiver.tsx`: #1726, #1830, #1850, #1853, #1858, #1859
- `pmis/apps/web/src/pages/settings/HomeScreenCard.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/settings/Identity.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/Imports.tsx`: #1672, #1673, #1674, #1678, #1726, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1830, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/InterfaceSettings.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1741, #1742, #1743, #1744, #1746, #1749, #1750, #1754, #1756, #1759, #1783, #1824, #1829, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/IssueTaskMap.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/ItemColumns.tsx`: #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/KanbanWip.tsx`: #1674, #1678, #1726, #1830, #1853, #1855, #1858, #1859, #1860, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/LinkDerivePanel.test.tsx`: #1681, #1711, #1712, #1772
- `pmis/apps/web/src/pages/settings/LinkDerivePanel.tsx`: #1681, #1711, #1712, #1772
- `pmis/apps/web/src/pages/settings/LinkHealthPanel.test.tsx`: #1703, #1714, #1772
- `pmis/apps/web/src/pages/settings/LinkHealthPanel.tsx`: #1703, #1714, #1772
- `pmis/apps/web/src/pages/settings/LinkTriggers.test.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/LinkTriggers.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/LinkTypesSettings.tsx`: #1722, #1737, #1814, #1815, #1816, #1824
- `pmis/apps/web/src/pages/settings/Lists.tsx`: #1596, #1672, #1673, #1674, #1678, #1713, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1856, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/LoginPage.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/LoginScreenSettings.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/MailKinds.tsx`: #1674, #1678, #1858, #1859, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/MailPolicy.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/MapSettings.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/MatrixCoverage.tsx`: #1726, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1754, #1756, #1783, #1830, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/MatrixSimulate.tsx`: #1744, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/MeasureRuleEditor.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/MediaGeoSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/MediaSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/MotionSettings.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/NewDeviceCode.tsx`: #1850, #1853, #1858, #1859
- `pmis/apps/web/src/pages/settings/Notifications.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/NumberSequences.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1754, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/OpenRecordSettings.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/OpsLimits.tsx`: #1674, #1678, #1853, #1858, #1859, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/OutboundSettings.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/PartyTypeMap.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/PmSchedulesSettings.tsx`: #1658, #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/ProgressRag.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/QrLabelSettings.tsx`: #1600, #1650
- `pmis/apps/web/src/pages/settings/RecycleBin.tsx`: #1658, #1726, #1749, #1754, #1830, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/RegisterColumns.tsx`: #1681, #1703, #1711, #1712, #1713, #1714, #1772, #1850, #1853, #1856, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/RegisterLinksPanel.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1816, #1850, #1853, #1858, #1859, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/RegisterRulesPanel.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/RegisterStatePanel.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/Retention.tsx`: #1674, #1678, #1850, #1853, #1858, #1859, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/RollupsSettings.tsx`: #1722, #1814
- `pmis/apps/web/src/pages/settings/Rules.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/SequenceSettings.tsx`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/pages/settings/Settings.tsx`: #1589, #1591, #1600, #1607, #1626, #1646, #1650, #1652, #1658, #1672, #1673, #1674, #1678, #1695, #1699, #1700, #1714, #1722, #1732, #1737, #1740, #1814, #1815, #1816, #1824, #1841, #1842, #1843, #1844, #1863, #1865, #1866, #1878
- `pmis/apps/web/src/pages/settings/SettingsChangeLog.tsx`: #1726, #1830
- `pmis/apps/web/src/pages/settings/SettingsGroupPage.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/SettingsHome.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/SettingsSaveBar.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/SettingsSidebar.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/SiteMasterColumns.tsx`: #1855, #1858, #1859, #1860, #1868
- `pmis/apps/web/src/pages/settings/SiteMerge.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/SlaRuleAdmin.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/SlaRules.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/SlaTasksPanel.tsx`: #1749, #1754, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/SnapshotSchedule.tsx`: #1674, #1678, #1749, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/StaffVisibility.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/StreamColumns.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/settings/StructureByTemplate.tsx`: #1749, #1855, #1860, #1868
- `pmis/apps/web/src/pages/settings/StructurePolicyCard.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/SupportAccess.tsx`: #1850, #1853, #1858, #1859
- `pmis/apps/web/src/pages/settings/SystemHealth.tsx`: #1749, #1754, #1855, #1860, #1868
- `pmis/apps/web/src/pages/settings/TaskSourceRules.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1754, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/TeamScopeMatch.tsx`: #1850, #1853, #1858, #1859
- `pmis/apps/web/src/pages/settings/TrainingMode.tsx`: #1672, #1673, #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/WarehouseBinsSettings.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/pages/settings/WarehouseLots.tsx`: #1646, #1652
- `pmis/apps/web/src/pages/settings/WebPushSettings.tsx`: #1726, #1830
- `pmis/apps/web/src/pages/settings/WeightSets.tsx`: #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/WorkflowStructure.tsx`: #1749, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/entityKindsSettings.test.tsx`: #1722, #1737, #1814, #1815, #1816, #1824
- `pmis/apps/web/src/pages/settings/linkTypesSettings.test.tsx`: #1722, #1737, #1814, #1815, #1816, #1824
- `pmis/apps/web/src/pages/settings/rollupsSettings.test.tsx`: #1722, #1814
- `pmis/apps/web/src/pages/settings/settingsDefaults.ts`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/settingsGroups.ts`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/settingsLayout.test.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/settingsSaveBar.test.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/settingsSwitchSkin.test.tsx`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/settingsWhereUsed.ts`: #1589, #1658, #1732, #1777
- `pmis/apps/web/src/pages/settings/studio/OldVersions.tsx`: #1726, #1830, #1850, #1853, #1858, #1859
- `pmis/apps/web/src/pages/settings/studio/Studio.tsx`: #1740, #1756, #1850, #1853, #1858, #1859, #1878
- `pmis/apps/web/src/pages/settings/studio/StudioAdd.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/studio/StudioAddColumn.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/studio/StudioClosing.tsx`: #1858, #1859
- `pmis/apps/web/src/pages/settings/studio/StudioColumns.tsx`: #1740, #1756, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868, #1878
- `pmis/apps/web/src/pages/settings/studio/StudioForms.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/studio/StudioLists.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/studio/StudioReview.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/warehouseLots.test.tsx`: #1646, #1652
- `pmis/apps/web/src/pages/settings/wf/Conditions.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/wf/Dialogs.tsx`: #1858, #1859
- `pmis/apps/web/src/pages/settings/wf/Forms.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/wf/SlaWeightSection.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settingsRedirects.test.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/siteBulkEdit.test.tsx`: #1743, #1746, #1783
- `pmis/apps/web/src/pages/siteIdentity.test.tsx`: #1743, #1746, #1783
- `pmis/apps/web/src/pages/studioColumns.test.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch10.test.ts`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch11.test.ts`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch12.test.ts`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch13.test.ts`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch14.test.ts`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch15.test.ts`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch16.test.ts`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch18.test.ts`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch19.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch20.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch21.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch22.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch23.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch24.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch25.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch26.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch27.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch28.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch29.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch30.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch31.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch32.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch33.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch34.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch35.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch36.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch37.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch38.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch39.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch40.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch41.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch42.test.ts`: #1860, #1868
- `pmis/apps/web/src/pages/tableBatch9.test.ts`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/pages/tables.test.tsx`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/pages/templates.test.tsx`: #1754, #1855, #1860, #1868
- `pmis/apps/web/src/pages/warehouseBins.test.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/pages/warehouseLogistics.test.tsx`: #1591, #1600, #1646, #1650, #1652
- `pmis/apps/web/src/pages/warehouseLotsReceipt.test.tsx`: #1646, #1652
- `pmis/apps/web/src/pages/warehouseLotsStock.test.tsx`: #1646, #1652
- `pmis/apps/web/src/pages/warehouseP7.test.tsx`: #1646, #1652
- `pmis/apps/web/src/pages/warehouseStores.test.tsx`: #1646, #1652
- `pmis/apps/web/src/pages/warehouseValuation.test.tsx`: #1646, #1652
- `pmis/apps/web/src/styles/index.css`: #1591, #1600, #1626, #1646, #1650, #1652, #1672, #1673, #1674, #1678, #1741, #1756, #1759, #1829, #1863, #1865, #1866, #1878
- `pmis/apps/web/src/styles/motion.css`: #1740, #1878
- `pmis/apps/web/src/styles/motionRoles.test.ts`: #1740, #1878
- `pmis/apps/web/src/styles/settingsUi.css`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/test/chooser.ts`: #1743, #1746, #1783
- `pmis/apps/web/src/test/dnd.ts`: #1713, #1847, #1848, #1856
- `pmis/db/sql/1373_grid_menus.sql`: #1841, #1842, #1843, #1844
- `pmis/db/sql/1390_confirmation_prefs.sql`: #1863, #1865, #1866
- `pmis/db/sql/1470_entity_locks_site_document.sql`: #1591, #1600, #1646, #1650, #1652
- `pmis/db/sql/1471_document_text_ocr.sql`: #1591, #1600, #1646, #1650, #1652
- `pmis/db/sql/1490_locks_overview.sql`: #1591, #1600, #1646, #1650, #1652
- `pmis/db/sql/1491_warehouse_item_bins.sql`: #1591, #1600, #1646, #1650, #1652
- `pmis/db/sql/1497_warehouse_valuation.sql`: #1646, #1652
- `pmis/db/sql/1510_warehouse_lots.sql`: #1646, #1652
- `pmis/db/sql/1519_ui_qr_labels.sql`: #1600, #1650
- `pmis/db/sql/1540_wh_stores.sql`: #1646, #1652
- `pmis/db/sql/1594_wh_store_stock.sql`: #1646, #1652
- `pmis/db/sql/1623_confirmation_prefs.sql`: #1672, #1673, #1674, #1678
- `pmis/db/sql/1627_link_derive.sql`: #1681, #1711, #1712
- `pmis/db/sql/1650_grid_menus.sql`: #1695, #1699, #1700
- `pmis/db/sql/1654_link_health.sql`: #1703, #1714
- `pmis/db/sql/1671_entity_kinds.sql`: #1814, #1815, #1816, #1824
- `pmis/db/sql/1672_record_links.sql`: #1814, #1815, #1816, #1824
- `pmis/db/sql/1760_auto_read_rule_seeds.sql`: #1711, #1712
- `pmis/db/sql/1763_record_links.sql`: #1722, #1737
- `pmis/db/sql/921_entity_kinds.sql`: #1722, #1737
- `pmis/db/sql/925_print_options.sql`: #1741, #1759, #1829
- `pmis/db/sql/996_card_mode_defaults.sql`: #1754, #1855, #1860, #1868
- `pmis/db/sql/app_grants.sql`: #1646, #1652, #1722, #1814
- `pmis/design/screens/app/settings-notifications-ar-dark.png`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/design/screens/latest/17-registry-visibility.png`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/docs/customer/README.md`: #1695, #1699, #1700, #1714, #1732, #1741, #1759, #1829, #1841, #1842, #1843, #1844, #1848
- `pmis/docs/customer/print-and-pdf.md`: #1741, #1759, #1829
- `pmis/docs/customer/register-grid-sort.md`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/docs/customer/register-grid-totals.md`: #1695, #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/docs/customer/register-range-paste.md`: #1699, #1700, #1841, #1842, #1843, #1844
- `pmis/docs/ops/data-reset.md`: #1722, #1732, #1737, #1814, #1815, #1816, #1824
- `pmis/docs/ops/print-and-pdf.md`: #1741, #1759, #1829
- `pmis/docs/plans/2026-11-29-cards-screens.md`: #1754, #1855, #1860, #1868
- `pmis/docs/plans/2026-11-29-table-aids.md`: #1754, #1855, #1860, #1868
- `pmis/docs/plans/2026-11-29-unified-dnd.md`: #1713, #1847, #1848, #1856
- `pmis/docs/plans/2026-11-30-table-batch-10.md`: #1754, #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-11.md`: #1754, #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-12.md`: #1754, #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-13.md`: #1754, #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-14.md`: #1754, #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-15.md`: #1754, #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-16.md`: #1754, #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-17.md`: #1754, #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-18.md`: #1754, #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-19.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-20.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-21.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-22.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-23.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-24.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-25.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-26.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-27.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-28.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-29.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-30.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-31.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-32.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-33.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-34.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-35.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-36.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-37.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-38.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-39.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-40.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-8.md`: #1754, #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-9.md`: #1754, #1855, #1860, #1868
- `pmis/docs/plans/2026-12-01-eng10-eng14-spec.md`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/docs/plans/2026-12-01-items-4-10-spec.md`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/docs/plans/2026-12-02-table-batch-41.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-12-02-table-batch-42.md`: #1860, #1868
- `pmis/docs/plans/specs/auto-read-rules-seed.md`: #1711, #1712
- `pmis/docs/plans/specs/entity-kinds.md`: #1722, #1737, #1814, #1815, #1816, #1824
- `pmis/docs/plans/specs/grid-excel-features.md`: #1841, #1842, #1843, #1844
- `pmis/docs/plans/specs/print-and-pdf.md`: #1741, #1759, #1829
- `pmis/docs/plans/specs/record-links.md`: #1722, #1737, #1814, #1815, #1816, #1824
- `pmis/docs/plans/specs/stored-rollups.md`: #1722, #1814
- `pmis/docs/plans/specs/warehouse-serial-valuation.md`: #1646, #1652
- `pmis/docs/reference/legacy-dashboard/GSDN_Dashboard.html`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/docs/reference/legacy-dashboard/src/sheetjs.html`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/docs/reference/relations-map.md`: #1607, #1646, #1652, #1658, #1677, #1679, #1681, #1703, #1711, #1712, #1714, #1722, #1732, #1737, #1772, #1814, #1815, #1816, #1824
- `pmis/docs/reference/settings-ui-coverage.md`: #1672, #1673, #1674, #1678, #1863, #1865, #1866
- `pmis/docs/spec/ds12-field-empty-state.md`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1783
- `pmis/docs/spec/sl11-select-to-chooser.md`: #1738, #1742, #1743, #1744, #1746, #1783
- `pmis/docs/spec/state-chip-coverage.md`: #1584, #1596
- `pmis/docs/spec/warehouse-lots-fefo.md`: #1646, #1652
- `pmis/docs/spec/warehouse-pick-list.md`: #1646, #1652
- `pmis/docs/spec/warehouse-qr-labels.md`: #1600, #1650
- `pmis/docs/spec/warehouse-store-stock.md`: #1646, #1652
- `pmis/docs/spec/warehouse-stores.md`: #1646, #1652
- `pmis/docs/specs/l1-link-derive.md`: #1681, #1711, #1712, #1772
- `pmis/docs/specs/l2-link-suggest.md`: #1677, #1772
- `pmis/docs/specs/l3-link-health.md`: #1703, #1714, #1772
- `pmis/docs/specs/l7-save-warnings.md`: #1679, #1772
