# P7: Sign out moves into the user menu

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

The top bar no longer has a separate Sign-out icon. The account chip (`topbar-user`) opens the user menu: My profile, Appearance, Change password, Sign out (`user-menu-signout`, icon plus text, last entry, separated by a rule). Same logout call, same redirect to /login. e2e specs use `signOutViaMenu(page)` from `e2e/helpers.ts`.

## Done (verified 2026-12-09)

- Sign out lives in the user menu as the last separated entry, same logout call and redirect: apps/web/src/components/Shell.tsx (topbar-user, user-menu-signout) and the e2e helper signOutViaMenu in apps/web/e2e/helpers.ts.
