# P7: Sign out moves into the user menu

Status (checked against main 2026-12-09): 1 of 1 points executed, 0 open.

The top bar no longer has a separate Sign-out icon. The account chip (`topbar-user`) opens the user menu: My profile, Appearance, Change password, Sign out (`user-menu-signout`, icon plus text, last entry, separated by a rule). Same logout call, same redirect to /login. e2e specs use `signOutViaMenu(page)` from `e2e/helpers.ts`.

## Done (verified 2026-12-09)

- Sign out lives in the user menu as the last separated entry, same logout call and redirect: apps/web/src/components/Shell.tsx (topbar-user, user-menu-signout) and the e2e helper signOutViaMenu in apps/web/e2e/helpers.ts.
