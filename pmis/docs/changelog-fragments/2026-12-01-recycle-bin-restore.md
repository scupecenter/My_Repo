## 2026-12-01 (added): Restoring withdrawn document files and showing merged sites in the recycle bin (ENG-2)
**Added**
- A restore button for each withdrawn file in the recycle bin. The file returns as a current version in its slot and the slot status is recomputed. It needs a reason and a step-up check, is recorded in the audit, and is for the System Admin only.
- Restoration is refused while the slot is under review or approved, or if there is a newer current version, or if the slot has reached the maximum number of files.
- A new table of merged (hidden) sites within the retention period, with a link to the kept site. View only, because merging moves the duplicate site's data and is not reversed from here.
- No change to roles or permissions.
