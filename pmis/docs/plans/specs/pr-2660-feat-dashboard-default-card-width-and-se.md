# feat(dashboard): default card width and section headings in Settings (DB-R) (BRN-06)

Spec note for PR #2660, corrected in the wave6 restack audit against main 6d5a2ec9560b.

## Audit result
- The carrier contains no dashboard feature code: its only code file was a reformatting of the
  hybrid-mode route list in `apps/web/src/pages/localSignIn.test.tsx` (comments dropped, lines
  rewrapped, same routes). That list has since grown on main, so the stale reformat is dropped
  rather than landed over the newer list.
- What lands is the record only: this spec note, the changelog fragment
  `docs/changelog-fragments/2026-12-04-pr2660-db-r.md` and the HANDOVER row.
- Migration: none. Contract: unchanged by this carrier. Strings: no change.
