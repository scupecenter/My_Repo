# Responsive tables: cards on narrow screens (SL-2 mobile, part 2)

New `components/ResponsiveTable.tsx`: a table inside an `overflow-x-auto` box. After each render it copies the header row texts to `data-label` on the body cells (cells with a column span are skipped) and adds `tbl-cards`. Below 768px the stylesheet shows each row as a card (header row hidden, label above value). A table without a header row only scrolls. From 768px up nothing changes.

Used by the 14 non-security Settings screens of the previous part (17 tables) and 7 components: CustomFactorsSettings, CompanyScoreCard, ChangePreview, InsightPanels, PlanBaselines (3 tables), EffectiveAccessCard, DashboardShare. Not used by StandardTable or TableStandard (off-limits) and not by Security tab screens.

The Settings Save bar gets class `settings-bar-sticky`; it is lifted above the mobile tab bar only under `:root[data-tabbar]` (set by Shell when the tab bar is on). This replaces the always-on offset of the previous part, which left a gap with the tab bar off.

Not covered: the register bars of #2390 still use the always-on offset (candidate row); no browser render; the 40 or so Settings tables that already had a scroll box keep it unchanged.
