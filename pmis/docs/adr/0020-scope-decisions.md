# ADR 0020: Scope decisions of 2026-11-28

- Status: Accepted, 2026-11-28 (owner decisions). Closed topics; reopen only through a new ADR.

## Decision
1. **Out of scope:** a native mobile app (the web app is responsive), a multi-project layer on top of one project database, an offensive security test (deferred, not cancelled).
2. **Kept:** the public intake form stays, with its own security tests.
3. **Not built:** a custom BI connection, public report links and drag-and-drop designers (see ADR 0016), and AI features (see ADR 0018).
4. **Lists the owner may still change** live in Settings (registers, links, notification rules, report options), not in code.

## Consequences
A request that falls in items 1 or 3 is answered with this ADR. Items under 2 and 4 follow the normal process in ADR 0019.
