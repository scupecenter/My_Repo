# tvMode sidebar test: bootstrap waits for the shell gate

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

## The flake
`src/components/tvMode.test.tsx` renders the full `App` and asks for `sidebar` (or `tv-exit`) with the default
findBy timeout of one second. The shell gate is a two-query waterfall: `Gate` waits for `/auth/session`, then
`GuestOrStaff` waits for the `me` query, and only then do `Shell` and the route render. On a loaded CI runner the
two round trips plus the first paint take longer than one second, so the query times out while nothing but the
toast provider has rendered. Seen three times on three PRs (#1254, #1398, #850); #1398's web tree was
byte-identical to a green main, so the failure is timing, not content. On an idle dev box the same bootstrap
already takes about 0.8s, just under the default.

## The fix
The three bootstrap finds (`tv-exit`, `sidebar`, `dash-tv`) get the repo-standard 10s budget
(`{ timeout: 10_000 }`, the pattern 25 existing tests already use with 8s and 11 with 10s). Every assertion is
unchanged: the menu and the TV-mode button must still render, TV mode must still hide them, and a shell that
never appears still fails the test, just without a one-second race. No production code, mock or handler changed.

## Not done
Making the shell gate itself faster or less waterfall-shaped is product work and out of scope here.

## Done (verified 2026-12-09)

tvMode.test.tsx uses { timeout: 10_000 } on the bootstrap finds
