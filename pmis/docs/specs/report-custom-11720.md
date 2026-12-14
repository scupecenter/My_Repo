# Customized Reports, citations, Ask presence (11720)

Carrier: Report Center ready reports. Conversational building lives in the
report-AI carrier, which consumes this preview; no parallel engine.

## Overlap resolution (no parallel build, nothing closed)
- Source governance / certification / lineage: its own carrier; publish here
  is a definition state, certification stays there.
- Scheduled reports and alerts: delivery, retries and alerts stay there;
  this carrier stores only the schedule definition and next slot.
- PMO metrics dictionary and OData: consumed as a ready-report source; no
  metric is defined here.
- Report layout designer: layout options are consumed; the designer surface
  stays there. Note both carriers use a `report_designs` table name for
  different option stores; union at merge must keep one table per store.
- Ready library, PDF, send, schedules, settings, company contacts: delivery
  and contacts stay there; ready/run/designs/advanced/custom stay here.
  Shared service/controller/catalogue files union into one class at merge.
- Reports settings, source index and library: settings/source/library stay
  there; `reports.custom` is a separate guarded key consumed by preview.

## Evidence labels
Only three labels are used in reports about this work: design agreement,
code uploaded, behavioral proof. A failing, neutral or conflicting check is
a design agreement, not operational acceptance. PMO, scheduled review,
role/membership aggregation and operational acceptance decisions stay open
until behavioral proof on the exact head.
