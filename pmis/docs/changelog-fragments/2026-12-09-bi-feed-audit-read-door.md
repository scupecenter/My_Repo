## 2026-12-09 (أمان): باب الدالة bi_feed_audit_read
English: bi_feed_audit_read now needs a signed-in actor (a feed read with an API token runs as its owner). No new grant.
Wave5 audit (2026-12-16): this gate already landed on main as migrations 9462 and 9474; this carrier now carries docs only, the duplicate 9493 migration and its test wording change were dropped at restack.
