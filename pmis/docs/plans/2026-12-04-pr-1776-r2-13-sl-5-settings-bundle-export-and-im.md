# Plan note for PR #1776: R2-13/SL-5: settings bundle export and import with a diff before applying (m191)

Written in the verification pass from the diff against `main`. It adds no scope.

## Steps
1. Review the changed files listed in the spec note `specs/pr-1776-r2-13-sl-5-settings-bundle-export-and-im.md`.
2. Run the typecheck and the tests listed there in CI.
3. Check connections: migration numbers unique against main and open heads, strings in en and ar, contract changes.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Status
Draft PR. Not merged by this note.
