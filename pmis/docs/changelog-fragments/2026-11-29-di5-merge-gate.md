## 2026-11-29 (DI-5): Who can merge duplicate sites
**Added**
- Merging a duplicate site into the surviving site (the existing feature) can now be done, in addition to the system admin, by whoever holds template editing, as long as the setting is enabled (migration 0935). The setting is in Settings > Import, changed by the system admin with a reason and audit, and it is disabled by default.
- A merge log under the setting: which site was merged into which site, by whom, and when.
- No automatic merging: every merge has two chosen sites and a reason, and nothing is deleted.
**Security**
- No new permission key: only the existing template editing is read. The system admin always remains able and cannot be switched off.
