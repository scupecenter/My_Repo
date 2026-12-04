# Plan: list and detail on the security log (V-3, people slice)

1. `components/SecurityLogListDetail.tsx` adopts the one `ListDetail` component: the entries of the security log as a list, the chosen entry opens beside it (J/K, arrows, Escape).
2. `pages/SecurityLog.tsx`: a Layout switch (Table, List and detail) kept in the address (`layout=split`, `ld=<id>`). Same rows, same filters, same export; the table stays the default.
3. The pane shows only what the table shows: event, outcome, time, person (or the masked identifier), actor, session, request id. The IP shows only to an admin, as in the table.
4. Tests: open, move, close; IP hidden from a non-admin.
5. No API, migration, permission or role change. Stacks on the V-3 registers PR.
