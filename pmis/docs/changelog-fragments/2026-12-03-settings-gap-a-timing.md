## "System values" screen: durations that were read from the database with no edit screen

### New
- In Settings > Data > System values: invitation link validity (hours), draft retention duration (days), catching up missed dashboard snapshots (days), and failed-mail retry intervals (minutes).
- The default values are the same ones previously in effect, so nothing changes until the admin saves a value. The limits are the database reader's limits.
- Every save with a written reason and If-Match, recorded in the audit log (`system_values_update`) with the value before and after.
- No new table, role or permission key. Saving requires `admin.settings` edit for all regions.
