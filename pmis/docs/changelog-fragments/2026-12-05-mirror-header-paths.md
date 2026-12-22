## Correcting the "Mirror:" lines in eight migrations

### Changed
- The "Mirror:" comment lines in migrations 0116, 0254, 0260, 0592, 0849, 0850, 0851 and 5066 pointed to files in db/sql that do not exist under that number. They now point to the actual copies: 115, 253, 259, 591, 849, 850, 851 and 5066.
- Comment only in both files (the migration and the byte-identical db/sql copy). No change to SQL or to folder numbers.
- A database that already applied the eight migrations carries the old checksum: the installer re-records the new checksum for exactly these eight corrections (an allowlist matching the name and both the old and new checksums in `migration-checksums.sh`) instead of stopping the installation, and that is recorded in the log. Any other difference still stops the installation, and the verify-only command reports the pending re-recording without writing anything.
