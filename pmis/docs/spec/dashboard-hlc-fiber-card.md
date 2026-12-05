# HLC Fiber dashboard card

HLC Fiber is its own dashboard card (`ops_hlc_fiber`), as important as power. The GECOL card (`ops_gecol_hlc`) now shows power only (GECOL).

- Data: the existing `gecol_hlc.hlc` part of `GET /dashboard/ops` (0.15.201). No new endpoint, no new query. Procurement requests are already in it: a waiting site is aged since the HLC request date, else the purchase request date of the linked Procurement order.
- Shows: sites in service out of the sites in scope with the percentage and a bar (the same look as the other KPI cards), the in-scope sites with no record, installed but not in service, and the waiting sites by age.
- Needs the HLC register view (otherwise "You cannot see the HLC register"). Read only. Region scope and the dashboard filter apply as before.
- Settings: the card joins the card catalogue by migration 1050 (additive, patches `dashboard_settings_catalogue()` like 0302), so it is shown, hidden and ordered per tab in Settings > Dashboard. A tab layout that does not list it shows it at the end.
- No permission or scope logic change.
