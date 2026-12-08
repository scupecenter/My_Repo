# Multi Project isolation (off by default)

- New switch `isolation` in the Multi Project settings. While it and the master switch are both on, restrictive row-level policies limit `sites` and every site-bound table to the projects the person belongs to. A System Admin and the seed path are unchanged. Sites with no project stay visible.
- Added only restrictive policies and three helper functions; no role, grant or existing policy changes. Migrations 9430 (policies) and 9431 (setting).
- Settings > Screens > Projects shows the switch, off by default.
