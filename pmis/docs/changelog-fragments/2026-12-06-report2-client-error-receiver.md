# 2026-12-06 — Client error receiver and alerts (9113, Report2 opportunity 5) + portfolio merge plan (opportunity 7)

POST /client-errors now has a receiver: signed-in reports are sanitised, stored
and fingerprinted; crossing the configured threshold (default 5 in 15 minutes,
setting `observability.client_errors`) raises one deduplicated in-system alert
visible on the System Log screen. Settings and alert acknowledgement are admin
doors with reason and audit. No external activation. The portfolio ordering and
merge plan is documented in `docs/plans/2026-12-06-portfolio-merge-order.md`.

العربية: مستقبِل أخطاء العميل وتنبيهاته وإعداداته، وخطة ترتيب ودمج المحفظة.
