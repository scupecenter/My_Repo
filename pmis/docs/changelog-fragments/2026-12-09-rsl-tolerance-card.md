## feat: بطاقة وصلات الميكروويف خارج حد RSL وإعداد الحد

### إضافة
- Setting `dashboard.rsl_tolerance` (default 3 dB, 0.1 to 20), Settings > Screens > Dashboard, changed with a reason, a step-up and If-Match, audited `dashboard_rsl_tolerance_update`. Migration 9526 (additive; no table, grant or permission change). Contract 0.15.9526.
- The dashboard card `rsl_tolerance` (off by default, added to a tab from the card list): the MW links outside the tolerance and the histogram of the RSL deviation (site master column CZ, |x| < 40). `GET /dashboard/extras` gains the optional section `rsl_deviation`.
- EN and AR texts, a customer note (`docs/customer/dash_rsl_tolerance.md`) and tests.
