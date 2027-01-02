## 2026-12-07: recurring weekly alert for an expired company document (FT-46)
**Addition**
- The "Company document expiry" alert rule (`company_doc_expiry`) now has an optional "repeat weekly while the document is expired" option (`repeat_weekly`). When on, the alert repeats once every full 7 days after the expiry date until the document is renewed. No repeat before the expiry date, and a renewed document is not alerted.
- The default did not change: one alert per document and expiry date. No new table and no new permissions, and the engine is the same.
