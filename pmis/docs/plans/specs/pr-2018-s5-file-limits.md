# PR 2018: S-5 files and exports limits

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

## Done (verified 2026-12-09)

## Goal
Four limits that sat in the code (company file size, media export items, online presence minutes, finance control rows) become one setting, edited in Settings > Data > Files and exports limits. Defaults are the former values, so nothing changes until an admin edits it. Security limits stay in Settings > Security > Limits.

## Change
Setting read and write through the settings door (reason required, audited). The Settings page card edits the four values. The last commit removes a duplicate copy of the files-limits mock state (FL_RANGES, flState, flEnv) that caused a parse error.

## Not done
Intervals and security limits are unchanged. CI is the gate; nothing was run locally.
