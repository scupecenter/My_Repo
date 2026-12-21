# PR 2018: S-5 files and exports limits

Status: built. Setting `files.limits`, migration 2771, contract 0.15.2771. No table, no permission key.

## Goal
Four limits that sat in the code (company file size, media export items, online presence minutes, finance control rows) become one setting, edited in Settings > Data > Files and exports limits. Defaults are the former values, so nothing changes until an admin edits it. Security limits stay in Settings > Security > Limits.

## Change
Setting read and write through the settings door (reason required, audited). The Settings page card edits the four values. The last commit removes a duplicate copy of the files-limits mock state (FL_RANGES, flState, flEnv) that caused a parse error.

## Not done
Intervals and security limits are unchanged. CI is the gate; nothing was run locally.
