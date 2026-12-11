# Health badge in site and company lists (C5-11)

One aggregate endpoint serves the health badge in the list rows: `GET /dashboard/site-health/batch?kind=site|company&ids=…` (1–100 ids, one call per page, never one request per row).

- A site's badge is the dashboard rollup's own region score (M5-6) — the same number as the site chip and the dashboard card, with the same band. A site outside the caller's region scope, or whose region has no score yet, shows no badge.
- A company's badge is its latest frozen monthly company score (K7), with the move against the previous frozen month (arrow and delta) and the frozen month in the tooltip. A company with no frozen score shows no badge.
- The badge is a number and a band, never the colour alone. The list re-reads at most every 5 minutes (a page load, not live).
- The band of a company score uses the dashboard health bands setting — the same edges as the health chip, on the same 0–100 scale.
- A site has no direction arrow yet: the history that carries the previous day lives in C5-10, which this build does not depend on. The batch can read that history for the site direction once C5-10 lands.
