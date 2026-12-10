# Bulk actions on register lists

The bulk bar of a register list gains three things, each a switch in Settings > Interface > Bulk actions on records (all on by default):

- **Approve selected**: shown when at least one selected record has the approve action. Opens a confirmation with a count preview. Each record is approved through its normal approve action (version check, rules); records the server does not allow are skipped and listed.
- **Count preview**: before a bulk approve or bulk void, the dialog says how many of the selected records can be done and how many will be skipped.
- **Select all matching**: when more records match the filters than are selected, one button loads the remaining pages (up to 2000) and selects all of them.

No change to rights: the server's allowed actions of each record decide. Migration 1103 adds the settings section only.
