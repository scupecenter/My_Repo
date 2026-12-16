# N-026 — merge order for the open Dashboard PRs

> Historical snapshot (2026-12-02), restacked 2026-12-16 for the record: this order is superseded as the current merge order by the integration-wave checking/merging now in progress; do not merge from this list without re-running the analysis against live main.

Successor of master-list row N-026 (the original 14 dashboard PRs; #663 and #1258 are merged). Written for the merge manager: merge in this order, then freeze, then split.

Snapshot: 2026-12-02, 58 open draft PRs against the live GitHub listing. Ordered so a PR whose branch contains another PR's head comes later (stacked bases first); ties break by PR number. Re-run the analysis before each merge session - the list drifts daily.

## Merge order

1. **#1579** feat(warehouse): lots with expiry on the receipt dialog (item 7, stacked on #1565)
2. **#1591** Items 22/4/10: locks overview, QR labels, warehouse bins (draft, off by default, stacked on #1552)
3. **#1592** REN-1 item 3: Expiry list as a scheduled export (pack expiry, migration 1536)
4. **#1595** WH-16: ENG-12 follow-ups (timesheet load, drawer, dashboard card, export, notices, suggestions, copy last week)
5. **#1600** feat(ui): QR labels for register records and warehouse items (WH-4)
6. **#1608** DB-P2: text size for the big numbers (View menu)
7. **#1611** DB-P3: TV mode text size and optional tab rotation — stacks on #1608
8. **#1616** DB-P4: saved Dashboard views keep tab, look, card order and hidden cards — stacks on #1611
9. **#1618** DB-P6: lazy dashboard cards and dashboard in parts — stacks on #1616
10. **#1620** FINAL-D1c: warranty and DLP hub tile
11. **#1625** DB-P6 web: staged dashboard fetch with per-card skeletons — stacks on #1618
12. **#1626** WH-22: lock icon in register tables
13. **#1639** feat(warehouse): per-store stock (WH-10, migration 1594)
14. **#1643** REN-1c: hook for further one-file lists on the scheduled export — stacks on #1592
15. **#1646** feat(warehouse): pick list of a delivery document (WH-10, no migration)
16. **#1650** feat(ui): tool record header (WH-4)
17. **#1652** feat(warehouse): bin per store (WH-10, migration 1602)
18. **#1653** REN-1c: Overdue tasks and SLA lists as scheduled exports (draft) — stacks on #1643
19. **#1674** Settings redesign phase 6: grouped sidebar, start page, save bar (rebuild of #1394)
20. **#1678** Settings redesign: shipped-defaults reader, migration 1624 (re-land of the unique part of #1395) — stacks on #1674
21. **#1685** Dashboard tab bar: keyboard pattern and a reachable unavailable reason (DB-T)
22. **#1717** feat(dashboard): Compare with on finance and ops cards, ref_date of GET /dashboard/ops (DB-P10b step 3)
23. **#1726** R3-2 rollout: remaining Intl and toLocaleString sites go through lib/format
24. **#1727** feat(dashboard): map marker for sites that reached a milestone since the earlier day (DB-P10b step 2b), stacked on #1717
25. **#1730** feat(web): ui Field and SettingsEmpty, first uses in Settings (DS-12), stacked on #924
26. **#1733** feat(web): dashboard per-card last updated and number source, Settings switch (DB-5 second part), stacked on #1044
27. **#1734** feat: company ranking by trade, read from team specializations (K6, m159b)
28. **#1738** feat(web): ChooserSelect, select metric and first Settings batch (SL-11 selects), stacked on #924
29. **#1742** feat(web): SL-11 selects to ChooserSelect, Settings batch 2 (11 selects), stacked on #1738 — stacks on #1738
30. **#1743** SL-11 batch 2: components, ten native selects to ChooserSelect (draft) — stacks on #1738
31. **#1744** feat(web): SL-11 selects to ChooserSelect, Settings batch 3 (8 selects), stacked on #1742 — stacks on #1742
32. **#1746** SL-11 batch 3: assign, invite and snag dialogs, ten native selects to ChooserSelect (draft) — stacks on #1743
33. **#1749** feat(web): DS-12 rollout batch 1, Field on 13 Settings rows, SettingsEmpty on 7 lists, stacked on #1730 — stacks on #1730
34. **#1752** feat(web): DB-N, phase scope card uses the one no-access line
35. **#1756** feat(web): DS-11 rollout, floating panels on the dark-mode aware shadow, stacked on #1000
36. **#1757** Dashboard: curve reads the Site Daily Reports (re-land of #1083 own commits)
37. **#1773** C-04: naming sweep - design and reference docs, guard extension at live path (supersedes #1495 #1496)
38. **#1777** FINAL-H1: finance per order (budget, committed, invoiced, advances) - clean re-land of #1229 own commits
39. **#1783** SL-11 batch 4: access guide, log filters, site admin edit, snag type, ten native selects to ChooserSelect (draft) — stacks on #1746
40. **#1818** Rebuild: dashboard site health score on main (SUP-73 base)
41. **#1819** Rebuild: site health chip on the Site page (R2-15) — stacks on #1818
42. **#1820** Rebuild: site health card follows the region filter (DB-3) — stacks on #1818
43. **#1824** UX-6 checklist sub-items from record links (re-land of #1118, migration 1678)
44. **#1829** E15c: Print / Save as PDF on the remaining lists and views
45. **#1830** R3-2: one value formatter (re-land of #897, every raw call converted)
46. **#1833** Dashboard speed: ANALYZE the _dtask temp table in dash_build_tasks (re-land of #251, migration 1960)
47. **#1850** DS-12 slice 1: Field component across Settings raw label blocks
48. **#1853** DS-12 slice 2: Field for the divorced htmlFor labels — stacks on #1850
49. **#1855** Table batch 41: scorecard, audit diff, job runs and deployments on StandardTable
50. **#1858** DS-12 slice 3: OptionRow/OptionChip/OptionGroup for the Settings option rows — stacks on #1853
51. **#1859** DS-12 close: OptionCard for the brand picker, accessible logo upload — stacks on #1858
52. **#1860** Table batch 42: export schedules on StandardTable — stacks on #1855
53. **#1861** Rebuild: Select-to-Chooser base (e3) on main
54. **#1862** Rebuild: LI-2 Select-to-Chooser rollout part 1 — stacks on #1861
55. **#1863** Rebuild: Settings UI phase 6 layout base on main
56. **#1865** Rebuild: UX-9 shipped-defaults endpoint, non-default dot and chip — stacks on #1863
57. **#1866** Rebuild: PIN-5 Settings pages pinned into Favourites — stacks on #1863
58. **#1868** Table batch 43: register state and register links panels on StandardTable — stacks on #1860

## Conflicts

Shared core files (i18n, HANDOVER, changelog fragments, openapi.yaml and schema.d.ts collide on almost every PR and are resolved mechanically, so they are not listed):

- `README.md`: #1625, #1829, #1866
- `pmis/README_AR.md`: #1855, #1860, #1868
- `pmis/apps/api/prisma/migrations/0760_expiry_radar_screen/migration.sql`: #1592, #1643, #1653
- `pmis/apps/api/prisma/migrations/0884_site_health_score/migration.sql`: #1818, #1819, #1820
- `pmis/apps/api/prisma/migrations/0996_card_mode_defaults/migration.sql`: #1855, #1860, #1868
- `pmis/apps/api/prisma/migrations/1390_confirmation_prefs/migration.sql`: #1863, #1865, #1866
- `pmis/apps/api/prisma/migrations/1450_expiry_radar_sources/migration.sql`: #1592, #1643, #1653
- `pmis/apps/api/prisma/migrations/1470_entity_locks_site_document/migration.sql`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/prisma/migrations/1471_document_text_ocr/migration.sql`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/prisma/migrations/1490_locks_overview/migration.sql`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/prisma/migrations/1491_warehouse_item_bins/migration.sql`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/prisma/migrations/1497_warehouse_valuation/migration.sql`: #1579, #1639, #1646, #1652
- `pmis/apps/api/prisma/migrations/1510_warehouse_lots/migration.sql`: #1579, #1639, #1646, #1652
- `pmis/apps/api/prisma/migrations/1519_ui_qr_labels/migration.sql`: #1600, #1650
- `pmis/apps/api/prisma/migrations/1536_expiry_export_pack/migration.sql`: #1592, #1643, #1653
- `pmis/apps/api/prisma/migrations/1540_wh_stores/migration.sql`: #1639, #1646, #1652
- `pmis/apps/api/prisma/migrations/1594_wh_store_stock/migration.sql`: #1639, #1646, #1652
- `pmis/apps/api/prisma/migrations/1623_confirmation_prefs/migration.sql`: #1674, #1678
- `pmis/apps/api/src/app.module.ts`: #1579, #1591, #1592, #1595, #1600, #1626, #1639, #1643, #1646, #1650, #1652, #1653, #1678, #1734, #1777, #1818, #1819, #1820, #1824, #1865
- `pmis/apps/api/src/dashboard/dashboard-alerts-strip.service.ts`: #1592, #1643, #1653
- `pmis/apps/api/src/dashboard/dashboard-ops.service.ts`: #1717, #1727
- `pmis/apps/api/src/dashboard/dashboard.service.ts`: #1618, #1625, #1773
- `pmis/apps/api/src/dashboard/site-health.controller.ts`: #1818, #1819, #1820
- `pmis/apps/api/src/dashboard/site-health.schema.ts`: #1818, #1819, #1820
- `pmis/apps/api/src/dashboard/site-health.service.ts`: #1818, #1819, #1820
- `pmis/apps/api/src/dashboard/warehouse-stock-card.controller.ts`: #1579, #1639, #1646, #1652
- `pmis/apps/api/src/documents/document-text.controller.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/documents/document-text.service.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/documents/ocr.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/entity-locks/entity-locks.controller.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/entity-locks/entity-locks.service.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/exports/expiry-pack.service.ts`: #1592, #1643, #1653
- `pmis/apps/api/src/exports/export-schedules.service.ts`: #1592, #1643, #1653
- `pmis/apps/api/src/exports/master-export.service.ts`: #1592, #1643, #1653, #1773
- `pmis/apps/api/src/exports/master-layout.ts`: #1757, #1773
- `pmis/apps/api/src/permissions/catalogue.ts`: #1595, #1757
- `pmis/apps/api/src/search/search.service.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/settings/entity-lock-settings.controller.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/settings/entity-lock-settings.service.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/settings/settings-defaults.controller.ts`: #1678, #1865
- `pmis/apps/api/src/settings/settings-defaults.service.ts`: #1678, #1865
- `pmis/apps/api/src/settings/settings-screens.controller.ts`: #1592, #1643, #1653, #1773
- `pmis/apps/api/src/settings/settings-screens.service.ts`: #1592, #1643, #1653, #1773
- `pmis/apps/api/src/settings/ui-prefs.ts`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/api/src/warehouse/valuation.ts`: #1579, #1639, #1646, #1652
- `pmis/apps/api/src/warehouse/warehouse-bins.controller.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/warehouse/warehouse-bins.service.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/src/warehouse/warehouse-config.service.ts`: #1591, #1600, #1639, #1646, #1650, #1652
- `pmis/apps/api/src/warehouse/warehouse-lots.controller.ts`: #1579, #1639, #1646, #1652
- `pmis/apps/api/src/warehouse/warehouse-lots.service.ts`: #1579, #1639, #1646, #1652
- `pmis/apps/api/src/warehouse/warehouse.controller.ts`: #1579, #1591, #1600, #1626, #1639, #1646, #1650, #1652
- `pmis/apps/api/src/warehouse/warehouse.service.ts`: #1579, #1591, #1600, #1626, #1639, #1646, #1650, #1652
- `pmis/apps/api/test/dashboard-ops-asof.test.ts`: #1717, #1727
- `pmis/apps/api/test/dashboard-parts.test.ts`: #1618, #1625
- `pmis/apps/api/test/entity-locks-site-document.test.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/test/export-schedules.test.ts`: #1592, #1643, #1653
- `pmis/apps/api/test/f20-dashboard-settings.test.ts`: #1734, #1757
- `pmis/apps/api/test/ocr.test.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/api/test/settings-defaults.test.ts`: #1678, #1865
- `pmis/apps/api/test/settings-screens-api.test.ts`: #1592, #1643, #1653
- `pmis/apps/api/test/site-health.test.ts`: #1818, #1819, #1820
- `pmis/apps/api/test/ui-features.test.ts`: #1600, #1650, #1777, #1824, #1829, #1855, #1860, #1868
- `pmis/apps/api/test/ui-identity.test.ts`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/api/test/warehouse-bins.test.ts`: #1591, #1600, #1646, #1650, #1652
- `pmis/apps/api/test/warehouse-logistics.test.ts`: #1639, #1646, #1652
- `pmis/apps/api/test/warehouse-lots-unit.test.ts`: #1579, #1639, #1646, #1652
- `pmis/apps/api/test/warehouse-valuation.test.ts`: #1579, #1639, #1646, #1652
- `pmis/apps/web/eslint.config.js`: #1861, #1862
- `pmis/apps/web/src/api/dashboard.ts`: #1618, #1625, #1717, #1727
- `pmis/apps/web/src/api/documentSearchIndex.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/api/entityLockSettings.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/api/entityLocks.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/api/expiryRadar.ts`: #1592, #1643, #1653
- `pmis/apps/web/src/api/qrLabels.ts`: #1600, #1650
- `pmis/apps/web/src/api/settings.ts`: #1579, #1639, #1646, #1652
- `pmis/apps/web/src/api/settingsDefaults.ts`: #1678, #1865
- `pmis/apps/web/src/api/siteHealth.ts`: #1818, #1819, #1820
- `pmis/apps/web/src/api/types.ts`: #1579, #1639, #1646, #1652, #1773
- `pmis/apps/web/src/api/uiFeatures.ts`: #1600, #1650, #1777, #1824, #1829, #1855, #1860, #1868
- `pmis/apps/web/src/api/warehouse.ts`: #1579, #1639, #1646, #1652
- `pmis/apps/web/src/api/warehouseBins.ts`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/api/warehouseLogistics.ts`: #1591, #1600, #1646, #1650, #1652
- `pmis/apps/web/src/api/warehouseStores.ts`: #1639, #1646, #1652
- `pmis/apps/web/src/components/AccessGuide.tsx`: #1783, #1861, #1862
- `pmis/apps/web/src/components/AdminTaskOverride.tsx`: #1743, #1746, #1783, #1861, #1862
- `pmis/apps/web/src/components/AssignDialog.tsx`: #1746, #1783, #1861, #1862
- `pmis/apps/web/src/components/AssignmentPanels.tsx`: #1861, #1862
- `pmis/apps/web/src/components/BatchReview.tsx`: #1726, #1743, #1746, #1783, #1861, #1862
- `pmis/apps/web/src/components/BulkSetFieldDialog.tsx`: #1861, #1862
- `pmis/apps/web/src/components/CalendarFeedSection.tsx`: #1726, #1830
- `pmis/apps/web/src/components/CalendarGrid.tsx`: #1726, #1830
- `pmis/apps/web/src/components/CardModesEditor.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/components/ChangedBadge.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/ChartView.tsx`: #1726, #1830
- `pmis/apps/web/src/components/ColumnDialog.tsx`: #1861, #1862
- `pmis/apps/web/src/components/Combobox.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/components/CompanyContactsDocuments.tsx`: #1861, #1862
- `pmis/apps/web/src/components/CompanyOnboarding.tsx`: #1743, #1746, #1783, #1861, #1862
- `pmis/apps/web/src/components/ConfirmationsCard.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/CountdownConfirm.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/DashViewMenu.tsx`: #1608, #1611, #1616, #1618, #1625
- `pmis/apps/web/src/components/DashboardShare.tsx`: #1726, #1743, #1746, #1783, #1830, #1861, #1862
- `pmis/apps/web/src/components/DelayPeriods.tsx`: #1743, #1746, #1783, #1861, #1862
- `pmis/apps/web/src/components/DocSlots.tsx`: #1591, #1600, #1626, #1646, #1650, #1652, #1861, #1862
- `pmis/apps/web/src/components/DocumentsGrid.tsx`: #1861, #1862
- `pmis/apps/web/src/components/DraftBar.tsx`: #1726, #1830
- `pmis/apps/web/src/components/EntityLocks.tsx`: #1591, #1600, #1626, #1646, #1650, #1652, #1743, #1746, #1783, #1861, #1862
- `pmis/apps/web/src/components/EntityQr.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/components/ExportLog.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/components/FilterBuilder.tsx`: #1861, #1862
- `pmis/apps/web/src/components/FindReplaceDialog.tsx`: #1861, #1862
- `pmis/apps/web/src/components/FormatRulesEditor.tsx`: #1861, #1862
- `pmis/apps/web/src/components/HealthChip.tsx`: #1819, #1820
- `pmis/apps/web/src/components/HistoryDialog.tsx`: #1726, #1830
- `pmis/apps/web/src/components/InfoBanner.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/InlineCell.tsx`: #1861, #1862
- `pmis/apps/web/src/components/InvitationsTab.tsx`: #1861, #1862
- `pmis/apps/web/src/components/InviteDialog.tsx`: #1746, #1783, #1861, #1862
- `pmis/apps/web/src/components/ItemBins.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/components/LabelPicker.tsx`: #1674, #1678, #1756, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/components/LazyBlock.test.tsx`: #1618, #1625
- `pmis/apps/web/src/components/LazyBlock.tsx`: #1618, #1625
- `pmis/apps/web/src/components/MediaViewer.tsx`: #1726, #1830
- `pmis/apps/web/src/components/NavLayoutEditor.tsx`: #1861, #1862
- `pmis/apps/web/src/components/OrgDialog.tsx`: #1861, #1862
- `pmis/apps/web/src/components/P4cPanels.tsx`: #1861, #1862
- `pmis/apps/web/src/components/PageHeader.tsx`: #1756, #1829
- `pmis/apps/web/src/components/PeoplePicker.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/components/PhoneCards.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/components/PhotoField.tsx`: #1861, #1862
- `pmis/apps/web/src/components/PrintSheet.tsx`: #1726, #1830
- `pmis/apps/web/src/components/RecordDocuments.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/components/RecordTemplateBar.tsx`: #1743, #1746, #1783, #1861, #1862
- `pmis/apps/web/src/components/RegisterDrawer.tsx`: #1600, #1650, #1777, #1824, #1829, #1830, #1861, #1862
- `pmis/apps/web/src/components/RegisterFieldTypes.tsx`: #1861, #1862
- `pmis/apps/web/src/components/RegisterFields.tsx`: #1861, #1862
- `pmis/apps/web/src/components/RegisterViews.tsx`: #1726, #1830
- `pmis/apps/web/src/components/SaveBar.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/SavedViews.tsx`: #1861, #1862
- `pmis/apps/web/src/components/Select.test.tsx`: #1861, #1862
- `pmis/apps/web/src/components/Select.tsx`: #1861, #1862
- `pmis/apps/web/src/components/Shell.tsx`: #1595, #1611, #1616, #1618, #1625
- `pmis/apps/web/src/components/Sidebar.tsx`: #1756, #1866
- `pmis/apps/web/src/components/SiteActivity.tsx`: #1726, #1830
- `pmis/apps/web/src/components/SiteAdminEdit.tsx`: #1783, #1861, #1862
- `pmis/apps/web/src/components/SiteDispatch.tsx`: #1726, #1830
- `pmis/apps/web/src/components/SiteDocuments.tsx`: #1861, #1862
- `pmis/apps/web/src/components/SiteGateField.tsx`: #1861, #1862
- `pmis/apps/web/src/components/SiteIdentity.tsx`: #1743, #1746, #1783, #1861, #1862
- `pmis/apps/web/src/components/SiteMap.tsx`: #1727, #1773
- `pmis/apps/web/src/components/SiteMasterGrid.tsx`: #1726, #1756, #1830
- `pmis/apps/web/src/components/SiteQr.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/components/SiteSnags.tsx`: #1746, #1783, #1824, #1829, #1861, #1862
- `pmis/apps/web/src/components/SiteTaskField.tsx`: #1861, #1862
- `pmis/apps/web/src/components/SitesBulkEdit.tsx`: #1743, #1746, #1783, #1861, #1862
- `pmis/apps/web/src/components/StageTimes.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/components/StandardTable.edit.test.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/components/StandardTable.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/components/SwitchRow.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/TableKit.tsx`: #1756, #1855, #1860, #1868
- `pmis/apps/web/src/components/TaskDrawer.tsx`: #1591, #1595, #1600, #1646, #1650, #1652, #1829
- `pmis/apps/web/src/components/TaskGrid.tsx`: #1829, #1861, #1862
- `pmis/apps/web/src/components/TaskRegisterFields.tsx`: #1861, #1862
- `pmis/apps/web/src/components/TasksBoard.tsx`: #1861, #1862
- `pmis/apps/web/src/components/Toast.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/Toggle.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/UnifiedFilter.tsx`: #1756, #1861, #1862
- `pmis/apps/web/src/components/WideTable.tsx`: #1861, #1862
- `pmis/apps/web/src/components/cardScreens.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/components/confirmationsCard.test.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/healthChip.test.tsx`: #1819, #1820
- `pmis/apps/web/src/components/logs/LogFilters.tsx`: #1783, #1861, #1862
- `pmis/apps/web/src/components/navItems.ts`: #1595, #1757
- `pmis/apps/web/src/components/navLayout.test.tsx`: #1595, #1757
- `pmis/apps/web/src/components/phoneCards.test.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/components/settingsUi.test.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/components/switchRow.test.tsx`: #1674, #1678, #1863, #1865, #1866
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
- `pmis/apps/web/src/lib/appearance.test.ts`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/lib/appearance.ts`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/lib/confirmPrefs.ts`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/lib/controlChanges.ts`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/lib/dashPrefs.test.ts`: #1608, #1611, #1616, #1618, #1625
- `pmis/apps/web/src/lib/dashPrefs.ts`: #1608, #1611, #1616, #1618, #1625
- `pmis/apps/web/src/lib/format.test.ts`: #1726, #1830
- `pmis/apps/web/src/lib/format.ts`: #1726, #1830
- `pmis/apps/web/src/lib/selectMetric.test.ts`: #1738, #1742, #1743, #1744, #1746, #1783
- `pmis/apps/web/src/lib/settingsStars.ts`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/lib/uiExtras.ts`: #1819, #1820
- `pmis/apps/web/src/lib/unsavedGuard.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/mocks/handlers.admin.ts`: #1592, #1643, #1653, #1757
- `pmis/apps/web/src/mocks/handlers.dashboard.ts`: #1625, #1773, #1818, #1819, #1820, #1824
- `pmis/apps/web/src/mocks/handlers.registers.ts`: #1773, #1777
- `pmis/apps/web/src/mocks/handlers.settings.ts`: #1579, #1592, #1595, #1600, #1639, #1643, #1646, #1650, #1652, #1653, #1678, #1734, #1757, #1773, #1777, #1818, #1819, #1820, #1824, #1829, #1855, #1860, #1865, #1868
- `pmis/apps/web/src/mocks/handlers.warehouse.ts`: #1579, #1591, #1600, #1626, #1639, #1646, #1650, #1652
- `pmis/apps/web/src/mocks/realApi.ts`: #1579, #1591, #1592, #1595, #1600, #1626, #1639, #1643, #1646, #1650, #1652, #1653, #1678, #1734, #1773, #1777, #1818, #1819, #1820, #1824, #1865
- `pmis/apps/web/src/mocks/settingsData.ts`: #1592, #1643, #1653
- `pmis/apps/web/src/pages/Absence.tsx`: #1595, #1861, #1862
- `pmis/apps/web/src/pages/AnnouncementResults.tsx`: #1855, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/Announcements.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/Approvals.tsx`: #1829, #1861, #1862
- `pmis/apps/web/src/pages/AsBuiltItems.tsx`: #1855, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/Assignments.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/CompaniesOnboarding.tsx`: #1855, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/CompanyRecords.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/pages/ContractorPerformance.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/ContractorsReports.tsx`: #1734, #1855, #1860, #1868
- `pmis/apps/web/src/pages/DailyPlan.tsx`: #1829, #1861, #1862
- `pmis/apps/web/src/pages/Dashboard.tsx`: #1595, #1608, #1611, #1616, #1618, #1625, #1685, #1717, #1727, #1733, #1734, #1756, #1818, #1819, #1820, #1829, #1861, #1862
- `pmis/apps/web/src/pages/Delegation.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/Departments.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/Field.tsx`: #1726, #1830, #1861, #1862
- `pmis/apps/web/src/pages/FinanceHub.tsx`: #1726, #1777
- `pmis/apps/web/src/pages/Inbox.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/ManualItems.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/Matrix.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/Messages.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/MyLabels.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/MyWork.tsx`: #1595, #1829, #1855, #1860, #1868
- `pmis/apps/web/src/pages/NewSite.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/OnlineNow.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/Profile.tsx`: #1674, #1678, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/Profiles.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/Reconciliation.tsx`: #1674, #1678, #1726, #1773, #1830, #1855, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/Register.tsx`: #1591, #1600, #1626, #1646, #1650, #1652, #1726, #1829, #1830, #1855, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/Roles.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/SecurityLog.tsx`: #1829, #1861, #1862
- `pmis/apps/web/src/pages/Site.tsx`: #1591, #1600, #1626, #1646, #1650, #1652, #1756, #1819, #1820, #1829
- `pmis/apps/web/src/pages/Sites.tsx`: #1829, #1855, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/StatusUpdates.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/TemplateMapping.tsx`: #1855, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/Templates.tsx`: #1829, #1861, #1862
- `pmis/apps/web/src/pages/UserDetail.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/Users.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/Warehouse.tsx`: #1579, #1591, #1600, #1626, #1639, #1646, #1650, #1652, #1726, #1773, #1829, #1830, #1861, #1862
- `pmis/apps/web/src/pages/WarehouseLogistics.tsx`: #1591, #1600, #1646, #1650, #1652, #1726, #1830, #1855, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/WarehouseStores.tsx`: #1639, #1646, #1652
- `pmis/apps/web/src/pages/Workload.tsx`: #1595, #1861, #1862
- `pmis/apps/web/src/pages/contractorPerformance.test.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/dailyPlan.test.tsx`: #1742, #1744
- `pmis/apps/web/src/pages/dailyPlanLocks.test.tsx`: #1743, #1746, #1783
- `pmis/apps/web/src/pages/dashboardBits.tsx`: #1726, #1733
- `pmis/apps/web/src/pages/dashboardChanges.tsx`: #1717, #1727
- `pmis/apps/web/src/pages/dashboardComparePlacesOps.test.tsx`: #1717, #1727
- `pmis/apps/web/src/pages/dashboardFinance.tsx`: #1717, #1726, #1727
- `pmis/apps/web/src/pages/dashboardL4.tsx`: #1717, #1727
- `pmis/apps/web/src/pages/dashboardLayout.ts`: #1616, #1618, #1625
- `pmis/apps/web/src/pages/dashboardOwnerAnswers.test.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/dashboardP2.test.tsx`: #1743, #1746, #1777, #1783
- `pmis/apps/web/src/pages/dashboardPeriod.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/dashboardQuickFilters.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/dashboardScorecard.tsx`: #1734, #1855, #1860, #1868
- `pmis/apps/web/src/pages/dashboardScurve.tsx`: #1726, #1734, #1757
- `pmis/apps/web/src/pages/dashboardSiteHealth.test.tsx`: #1818, #1819, #1820
- `pmis/apps/web/src/pages/dashboardSiteHealth.tsx`: #1818, #1819, #1820
- `pmis/apps/web/src/pages/dashboardStock.tsx`: #1579, #1639, #1646, #1652
- `pmis/apps/web/src/pages/dashboardView.test.tsx`: #1608, #1611, #1616, #1618, #1625
- `pmis/apps/web/src/pages/dashboardViewLayout.test.ts`: #1616, #1618, #1625
- `pmis/apps/web/src/pages/docsRegistersSnags.test.tsx`: #1746, #1783
- `pmis/apps/web/src/pages/documentSearchIndex.test.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/pages/entityLockSettings.test.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/pages/entityLocks.test.tsx`: #1743, #1746, #1783
- `pmis/apps/web/src/pages/entityQr.test.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/pages/exportSchedules.test.tsx`: #1592, #1643, #1653, #1744, #1860, #1868
- `pmis/apps/web/src/pages/gecolHlcCounts.test.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/invitations.test.tsx`: #1746, #1783
- `pmis/apps/web/src/pages/labels.test.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/library.test.tsx`: #1591, #1600, #1646, #1650, #1652
- `pmis/apps/web/src/pages/library/Archive.tsx`: #1591, #1600, #1626, #1646, #1650, #1652, #1829
- `pmis/apps/web/src/pages/library/Forms.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/library/Media.tsx`: #1726, #1829, #1830, #1861, #1862
- `pmis/apps/web/src/pages/localSignIn.test.tsx`: #1579, #1591, #1592, #1600, #1626, #1639, #1643, #1646, #1650, #1652, #1653, #1734, #1773, #1777, #1818, #1819, #1820, #1824, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/logs/ActivityReport.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/logs/AuditLog.tsx`: #1829, #1855, #1860, #1868
- `pmis/apps/web/src/pages/logs/JobRuns.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/logs/MailDelivery.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/logs/OnlineSessions.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/logs/SystemLog.tsx`: #1829, #1861, #1862
- `pmis/apps/web/src/pages/matrixCoverage.test.tsx`: #1855, #1860, #1862, #1868
- `pmis/apps/web/src/pages/messagesAnnouncements.test.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/p4c.test.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/p6DocsSnags.test.tsx`: #1746, #1783
- `pmis/apps/web/src/pages/peopleRealShapes.test.tsx`: #1746, #1783
- `pmis/apps/web/src/pages/phase3a.test.tsx`: #1746, #1783
- `pmis/apps/web/src/pages/phase4b.test.tsx`: #1591, #1600, #1646, #1650, #1652
- `pmis/apps/web/src/pages/settings/AlertRules.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/AlertSettings.tsx`: #1674, #1678, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/AlertsOverview.tsx`: #1592, #1643, #1653
- `pmis/apps/web/src/pages/settings/ArchiveSettings.tsx`: #1674, #1678, #1850, #1853, #1858, #1859, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/Calendar.tsx`: #1674, #1678, #1726, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1830, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/CommentThreadsSettings.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/CompanyDocumentTypes.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/CompanyOnboardingItems.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/CompanyScoreSettings.tsx`: #1674, #1678, #1734, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/ConfigChanges.tsx`: #1730, #1749, #1853, #1858, #1859
- `pmis/apps/web/src/pages/settings/ContractorPerfThresholds.tsx`: #1674, #1678, #1850, #1853, #1858, #1859, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/ContractorRules.tsx`: #1674, #1678, #1850, #1853, #1858, #1859, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/CurveSource.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/CustomRegisters.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/DailyPlanSettings.tsx`: #1674, #1678, #1742, #1744, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DashDefaultFilterSettings.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DashEmptyStateSettings.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DashNumberFormatSettings.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DashboardSettings.tsx`: #1674, #1678, #1730, #1733, #1734, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1818, #1819, #1820, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/DataHubSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DataQuality.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DataReset.tsx`: #1726, #1830, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/DeriveRules.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DisplaySettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DocumentLibrary.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/DocumentMarksSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/DocumentSearchIndex.tsx`: #1591, #1600, #1626, #1646, #1650, #1652, #1726, #1830
- `pmis/apps/web/src/pages/settings/DuplicateRows.tsx`: #1674, #1678, #1742, #1744, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/EntityLockSettings.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/pages/settings/ExpiryList.tsx`: #1592, #1643, #1653
- `pmis/apps/web/src/pages/settings/ExpiryRadar.tsx`: #1592, #1643, #1653
- `pmis/apps/web/src/pages/settings/ExportSchedules.tsx`: #1592, #1643, #1653, #1726, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1830, #1850, #1853, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/FieldPwaSettings.test.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/FieldPwaSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/FinanceHubSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1777, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/FinanceReadersPanel.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/ForecastMethod.tsx`: #1674, #1678, #1749, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/ForecastWindow.tsx`: #1674, #1678, #1730, #1749, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/FormTemplates.tsx`: #1749, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/GecolHlcCounts.tsx`: #1726, #1830, #1855, #1860, #1868
- `pmis/apps/web/src/pages/settings/GecolOrderWarnings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/GoalsSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/HealthBands.tsx`: #1674, #1678, #1749, #1850, #1853, #1858, #1859, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/HistoricalWaiver.tsx`: #1726, #1830, #1850, #1853, #1858, #1859
- `pmis/apps/web/src/pages/settings/HomeScreenCard.tsx`: #1861, #1862
- `pmis/apps/web/src/pages/settings/Identity.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/Imports.tsx`: #1674, #1678, #1726, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1830, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/InterfaceSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1824, #1829, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/IssueTaskMap.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/ItemColumns.tsx`: #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/KanbanWip.tsx`: #1674, #1678, #1726, #1830, #1853, #1855, #1858, #1859, #1860, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/LinkTriggers.test.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/LinkTriggers.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/Lists.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/LoginPage.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/LoginScreenSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/MailKinds.tsx`: #1674, #1678, #1858, #1859, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/MailPolicy.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/MapSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/MatrixCoverage.tsx`: #1726, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1830, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/MatrixSimulate.tsx`: #1744, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/MeasureRuleEditor.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/MediaGeoSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/MediaSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/MotionSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/NewDeviceCode.tsx`: #1850, #1853, #1858, #1859
- `pmis/apps/web/src/pages/settings/Notifications.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/NumberSequences.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/OpenRecordSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/OpsLimits.tsx`: #1674, #1678, #1853, #1858, #1859, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/OtherReminders.tsx`: #1592, #1643, #1653
- `pmis/apps/web/src/pages/settings/OutboundSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/PartyTypeMap.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/PmSchedulesSettings.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/ProgressRag.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/QrLabelSettings.tsx`: #1600, #1650
- `pmis/apps/web/src/pages/settings/RecycleBin.tsx`: #1726, #1749, #1830, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/RegisterColumns.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/RegisterLinksPanel.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/RegisterRulesPanel.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/RegisterStatePanel.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/Retention.tsx`: #1674, #1678, #1850, #1853, #1858, #1859, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/Rules.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/SequenceSettings.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/settings/Settings.tsx`: #1579, #1591, #1592, #1595, #1600, #1626, #1639, #1643, #1646, #1650, #1652, #1653, #1674, #1678, #1734, #1773, #1824, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/SettingsChangeLog.tsx`: #1726, #1830
- `pmis/apps/web/src/pages/settings/SettingsGroupPage.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/SettingsHome.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/SettingsSaveBar.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/SettingsSidebar.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/SiteHealthWeights.tsx`: #1818, #1819, #1820
- `pmis/apps/web/src/pages/settings/SiteMasterColumns.tsx`: #1855, #1858, #1859, #1860, #1868
- `pmis/apps/web/src/pages/settings/SiteMerge.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/SlaRuleAdmin.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/SlaRules.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/SlaTasksPanel.tsx`: #1749, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/SnapshotSchedule.tsx`: #1674, #1678, #1749, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/StaffVisibility.tsx`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/StreamColumns.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/settings/StructureByTemplate.tsx`: #1749, #1855, #1860, #1868
- `pmis/apps/web/src/pages/settings/StructurePolicyCard.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/SupportAccess.tsx`: #1850, #1853, #1858, #1859
- `pmis/apps/web/src/pages/settings/SystemHealth.tsx`: #1749, #1855, #1860, #1868
- `pmis/apps/web/src/pages/settings/TaskSourceRules.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1863, #1865, #1866, #1868
- `pmis/apps/web/src/pages/settings/TeamScopeMatch.tsx`: #1850, #1853, #1858, #1859
- `pmis/apps/web/src/pages/settings/TrainingMode.tsx`: #1674, #1678, #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1756, #1783, #1850, #1853, #1858, #1859, #1861, #1862, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/WarehouseBinsSettings.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/pages/settings/WarehouseLots.tsx`: #1579, #1639, #1646, #1652
- `pmis/apps/web/src/pages/settings/WebPushSettings.tsx`: #1726, #1830
- `pmis/apps/web/src/pages/settings/WeightSets.tsx`: #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/WorkflowStructure.tsx`: #1749, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/alertsOverview.test.tsx`: #1592, #1643, #1653
- `pmis/apps/web/src/pages/settings/expiryRadar.test.tsx`: #1592, #1643, #1653
- `pmis/apps/web/src/pages/settings/settingsDefaults.ts`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/settingsGroups.ts`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/settingsLayout.test.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/settingsSaveBar.test.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/settingsSwitchSkin.test.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/settings/settingsWhereUsed.ts`: #1592, #1595, #1643, #1653, #1777
- `pmis/apps/web/src/pages/settings/studio/OldVersions.tsx`: #1726, #1830, #1850, #1853, #1858, #1859
- `pmis/apps/web/src/pages/settings/studio/Studio.tsx`: #1756, #1850, #1853, #1858, #1859
- `pmis/apps/web/src/pages/settings/studio/StudioAdd.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/studio/StudioAddColumn.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/studio/StudioClosing.tsx`: #1858, #1859
- `pmis/apps/web/src/pages/settings/studio/StudioColumns.tsx`: #1756, #1850, #1853, #1855, #1858, #1859, #1860, #1861, #1862, #1868
- `pmis/apps/web/src/pages/settings/studio/StudioForms.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/studio/StudioLists.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/studio/StudioReview.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/warehouseLots.test.tsx`: #1579, #1639, #1646, #1652
- `pmis/apps/web/src/pages/settings/wf/Conditions.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/wf/Dialogs.tsx`: #1858, #1859
- `pmis/apps/web/src/pages/settings/wf/Forms.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settings/wf/SlaWeightSection.tsx`: #1850, #1853, #1858, #1859, #1861, #1862
- `pmis/apps/web/src/pages/settingsRedirects.test.tsx`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/pages/siteBulkEdit.test.tsx`: #1743, #1746, #1783
- `pmis/apps/web/src/pages/siteIdentity.test.tsx`: #1743, #1746, #1783
- `pmis/apps/web/src/pages/studioColumns.test.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch10.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch11.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch12.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch13.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch14.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch15.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch16.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tableBatch18.test.ts`: #1855, #1860, #1868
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
- `pmis/apps/web/src/pages/tableBatch9.test.ts`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/tables.test.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/templates.test.tsx`: #1855, #1860, #1868
- `pmis/apps/web/src/pages/warehouseBins.test.tsx`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/apps/web/src/pages/warehouseLogistics.test.tsx`: #1591, #1600, #1646, #1650, #1652
- `pmis/apps/web/src/pages/warehouseLotsReceipt.test.tsx`: #1579, #1639, #1646, #1652
- `pmis/apps/web/src/pages/warehouseLotsStock.test.tsx`: #1579, #1639, #1646, #1652
- `pmis/apps/web/src/pages/warehouseP7.test.tsx`: #1639, #1646, #1652, #1773
- `pmis/apps/web/src/pages/warehouseStores.test.tsx`: #1639, #1646, #1652
- `pmis/apps/web/src/pages/warehouseValuation.test.tsx`: #1579, #1639, #1646, #1652
- `pmis/apps/web/src/styles/appearance.css`: #1608, #1611, #1616, #1618, #1625
- `pmis/apps/web/src/styles/index.css`: #1591, #1600, #1626, #1646, #1650, #1652, #1674, #1678, #1756, #1829, #1863, #1865, #1866
- `pmis/apps/web/src/styles/settingsUi.css`: #1674, #1678, #1863, #1865, #1866
- `pmis/apps/web/src/styles/tokens.css`: #1756, #1773
- `pmis/apps/web/src/test/chooser.ts`: #1743, #1746, #1783
- `pmis/db/sql/1390_confirmation_prefs.sql`: #1863, #1865, #1866
- `pmis/db/sql/1450_expiry_radar_sources.sql`: #1592, #1643, #1653
- `pmis/db/sql/1470_entity_locks_site_document.sql`: #1591, #1600, #1646, #1650, #1652
- `pmis/db/sql/1471_document_text_ocr.sql`: #1591, #1600, #1646, #1650, #1652
- `pmis/db/sql/1490_locks_overview.sql`: #1591, #1600, #1646, #1650, #1652
- `pmis/db/sql/1491_warehouse_item_bins.sql`: #1591, #1600, #1646, #1650, #1652
- `pmis/db/sql/1497_warehouse_valuation.sql`: #1579, #1639, #1646, #1652
- `pmis/db/sql/1510_warehouse_lots.sql`: #1579, #1639, #1646, #1652
- `pmis/db/sql/1519_ui_qr_labels.sql`: #1600, #1650
- `pmis/db/sql/1536_expiry_export_pack.sql`: #1592, #1643, #1653
- `pmis/db/sql/1540_wh_stores.sql`: #1639, #1646, #1652
- `pmis/db/sql/1594_wh_store_stock.sql`: #1639, #1646, #1652
- `pmis/db/sql/1623_confirmation_prefs.sql`: #1674, #1678
- `pmis/db/sql/759_expiry_radar_screen.sql`: #1592, #1643, #1653
- `pmis/db/sql/884_site_health_score.sql`: #1818, #1819, #1820
- `pmis/db/sql/996_card_mode_defaults.sql`: #1855, #1860, #1868
- `pmis/db/sql/app_grants.sql`: #1579, #1639, #1646, #1652
- `pmis/design/screens/app/settings-notifications-ar-dark.png`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/design/screens/latest/17-registry-visibility.png`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/design/tokens.css`: #1756, #1773
- `pmis/docs/ops/expiry-radar.md`: #1592, #1643, #1653
- `pmis/docs/ops/scheduled-exports.md`: #1592, #1643, #1653
- `pmis/docs/plans/2026-11-29-cards-screens.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-29-table-aids.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-10.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-11.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-12.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-13.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-14.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-15.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-16.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-17.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-18.md`: #1855, #1860, #1868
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
- `pmis/docs/plans/2026-11-30-table-batch-8.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-11-30-table-batch-9.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-12-01-eng10-eng14-spec.md`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/docs/plans/2026-12-01-items-4-10-spec.md`: #1591, #1600, #1626, #1646, #1650, #1652
- `pmis/docs/plans/2026-12-02-table-batch-41.md`: #1855, #1860, #1868
- `pmis/docs/plans/2026-12-02-table-batch-42.md`: #1860, #1868
- `pmis/docs/plans/specs/expiry-radar.md`: #1592, #1643, #1653
- `pmis/docs/plans/specs/warehouse-serial-valuation.md`: #1579, #1639, #1646, #1652
- `pmis/docs/reference/legacy-dashboard/GSDN_Dashboard.html`: #1579, #1591, #1600, #1626, #1639, #1646, #1650, #1652, #1773
- `pmis/docs/reference/legacy-dashboard/src/sheetjs.html`: #1579, #1591, #1600, #1626, #1639, #1646, #1650, #1652
- `pmis/docs/reference/relations-map.md`: #1579, #1608, #1611, #1616, #1618, #1620, #1625, #1639, #1646, #1652, #1717, #1727, #1733, #1734, #1818, #1819, #1820, #1824
- `pmis/docs/reference/settings-ui-coverage.md`: #1674, #1678, #1863, #1865, #1866
- `pmis/docs/spec/dashboard-compare-all-places.md`: #1717, #1727
- `pmis/docs/spec/dashboard-lazy-parts.md`: #1618, #1625
- `pmis/docs/spec/dashboard-number-size.md`: #1608, #1611, #1616, #1618, #1625
- `pmis/docs/spec/dashboard-saved-view-look.md`: #1616, #1618, #1625
- `pmis/docs/spec/dashboard-tv-mode.md`: #1611, #1616, #1618, #1625
- `pmis/docs/spec/ds12-field-empty-state.md`: #1730, #1738, #1742, #1743, #1744, #1746, #1749, #1783
- `pmis/docs/spec/health-chip.md`: #1819, #1820
- `pmis/docs/spec/site-health-score.md`: #1818, #1819, #1820
- `pmis/docs/spec/sl11-select-to-chooser.md`: #1738, #1742, #1743, #1744, #1746, #1783
- `pmis/docs/spec/warehouse-lots-fefo.md`: #1579, #1639, #1646, #1652
- `pmis/docs/spec/warehouse-pick-list.md`: #1646, #1652
- `pmis/docs/spec/warehouse-qr-labels.md`: #1600, #1650
- `pmis/docs/spec/warehouse-store-stock.md`: #1639, #1646, #1652
- `pmis/docs/spec/warehouse-stores.md`: #1639, #1646, #1652
