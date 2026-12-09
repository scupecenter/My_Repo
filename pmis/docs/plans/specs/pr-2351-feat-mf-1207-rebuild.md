# PR 2351: MF-1207 rebuild, code stripped (close-candidate)

Status: draft, close-candidate. Documentation only in the net diff against main: no migration, no contract change, no code change, no permission change.

## What happened
The branch was opened as a rebuild of the uncovered parts of closed #1207 (cross-spawn bump, default dashboard tile widths, automatic snag from a failed result, folded register_records triggers, row-level security coverage guard in CI, two code-scanning fixes, upload-policy test retry, animated dashboard pipeline style). The personal API tokens and the security-pages allow-list were split out to #2356.
Commit `02f2eb4d5f` then stripped the carried base migrations and the feature content, because it is carried by #1840 and #2799 (migrations 1871 and 4121-4124). Earlier commits stay in the history; nothing was rewritten.

## Net change against main
- One HANDOVER row, this spec, a plan note and one Arabic changelog fragment.
- Migrations named in the history (0890, 0893, 1113, 1114, 1365, 1368, 1369) are not part of the net change.

## Tests
None in the net diff. CI is the gate.

## Next
Close once #1840 and #2799 are merged. The close is the owner's decision.
