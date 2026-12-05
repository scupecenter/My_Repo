# SUP-53, second batch: lists that still read one capped page

Base: the stack of #1380 (Documents, Library, Announcements) and #1387 (My Work, Approvals, warehouse lists). They use `useCursorList` (200 rows a page, flat `data`) and the `LoadMore` bar. This change applies the same pattern to the single-page lists found by scanning `api.get<Page<...>>` calls.

## Converted here
| List | Hook | Screen | Test id |
|---|---|---|---|
| Users | `useUsers` | pages/Users.tsx | users-more |
| Invitations | `useInvitations` | components/InvitationsTab.tsx | invitations-more |
| Site drafts | `useSiteDrafts` | pages/NewSite.tsx | ns-more |
| Gate log | `useGateLog` | pages/Warehouse.tsx | wh-gate-more |

Behaviour: first page asks `limit=200`; the bar shows "Showing N of T" (or "More are available" when the server sends no total); Load more adds the next page and keeps the rows already shown; a failed page keeps the rows and retries the same cursor. The optimistic deactivate and delete in api/settings.ts rewrite every loaded page and roll back on error.

No server, contract, migration, table, policy or permission change.

## Still one page (review only, not changed)
Notifications, delegations, absences, groups, security log, active sessions, import batches, master runs, comments and history, quality records for a site. Each needs its own decision on whether the cap can be reached in real use and whether the server list supports a cursor. They are listed so the owner can choose which to convert.

## Tests
src/pages/cursorListsAdmin.test.tsx (Users, Invitations). phase3b users tests cover the optimistic path on the new cache shape.
