# Gap 40: parity test of token scopes and guest modules

Status: built in this PR (tests only; one `export` added to `READ_PREFIXES`).

## Problem
Two lists exist twice: the API token scopes (SQL `api_token_scopes()` and TS `TOKEN_SCOPE_PREFIXES`) and the guest view (SQL `guest_access_modules()` and TS `READ_PREFIXES`). Nothing stopped them drifting apart.

## What is checked (file checks, no database)
- Token scopes: the SQL set equals the keys of `TOKEN_SCOPE_PREFIXES`; each is a `:read` scope with at least one route prefix.
- Guest modules: every SQL module has a route mapping in the test (the register modules are read through `/registers`), every mapped route is a guest read prefix, and every guest read prefix is a module route or a shell route (session, me, regions, ui, health, nav layout, identity).

A new scope, module or prefix on one side fails the test until the other side and the mapping are updated. At this head the lists agree.

No table, column, key or behaviour change.
