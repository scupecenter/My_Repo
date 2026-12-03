# Settings on a 390px screen: tables and the Save bar

Audit of pages/settings (source read, no render): 14 non-security screens render a `<table>` with no scroll box, so a wide table widens the page on a phone: AlertRules, AutomationCentre, CustomRegisters, DashboardSettings, ExportSchedules, GecolHlcCounts, Imports, KanbanWip, MatrixCoverage, OutboundSettings, RecycleBin, SequenceSettings, StructureByTemplate, WorkflowStructure. Also the shell's sticky Save bar (`bottom-0`, z-10) sits under the fixed mobile tab bar (z-30).

Change: each table is wrapped in `<div className="overflow-x-auto">` (17 tables). The bar uses `bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30` below `md` and `bottom-0 z-10` from `md` up. Layout only; no logic, rights or values change.

Not covered: a card layout for these tables (they scroll); screens under the Security tab (untouched); the bar's offset applies even when the mobile tab bar is switched off (it leaves a gap); components outside pages/settings with unwrapped tables (CustomFactorsSettings, CompanyScoreCard, ChangePreview, InsightPanels, PlanBaselines, EffectiveAccessCard, DashboardShare): candidate rows.
