## Database security tests: updating stale expectations after the 11 and 13 December rounds

### Changed
- The NL-31 case expectation rises from 67 to 73 keys in the menu catalogue: "mail" from migration 2200 (the mail section), the two keys "library.templates" and "library.media" from migration 0981 (the library menu), the "site_daily_reports" key from migration 1770, and the two keys "sms_connectors" and "calendar_connectors" from migration 3830. No change to any permission or policy.
- The WL-17 case expectation follows migration 9611 (no upper limit on the number of sites): the message is now "Choose at least one site." instead of "Choose 1 to 5000 sites".
- Cases HW-23 and HW-25 now use the "logs.retention" setting (unprotected, from migration 0044) instead of the smallest key: the smallest key became "advanced_ops", which is protected since migration 9120, so guard 0072 rejected it before the exemption guard. No change to the two guards.
- The EXT-07 case expectation follows the rename to Sham (8853): the owner is now "sham_definer" and execution belongs to the application role "sham_app" instead of the two old names.
- The six EXT-DOOR door expectations follow the message text that names the required job ("signed scim_inbound job" and the like) instead of the generic string "signed job".
- Case LOG-21 now calls "log_set_retention" with five arguments as it became in migration 1844 (audit-log days as a third argument): the rejection for a non-admin is unchanged (42501) and there is no change to the function.
- The SCR-27 case expectation rises from 49 to 52 types in the mail-type catalogue: "due_date" from migration 9885 and "due_date_overdue" and "due_date_escalation" from migration 9886, all of them not recommended, so the recommended count is unchanged.
- The DR-20 case expectation adds to the site-linked reset scope the parts "calendar_connectors", "site_daily_reports" and "sms_connectors" (migrations 1770 and 3830, all with scope "{sites}").
