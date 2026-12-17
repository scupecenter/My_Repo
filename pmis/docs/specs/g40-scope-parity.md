# Gap 40: parity test of token scopes and guest modules

Status: built in this PR (tests only; one `export` added to `READ_PREFIXES`).

## Problem
Two lists exist twice: the API token scopes (SQL `api_token_scopes()` and TS `TOKEN_SCOPE_PREFIXES`) and the guest view (SQL `guest_access_modules()` and TS `READ_PREFIXES`). Nothing stopped them drifting apart.

## What is checked (file checks, no database)
- Token scopes: every assignable SQL scope is a key of `TOKEN_SCOPE_PREFIXES`, and the only TS-only scopes are the documented `reports:bi_read` (BI feed) and `integrations:read` (integration feeds); each is a read scope with at least one route prefix. `TOKEN_SCOPE_PREFIXES` is exported for the test, like `READ_PREFIXES`.
- Guest modules: every SQL module has a route mapping in the test (the register modules are read through `/registers`), every mapped route is a guest read prefix, and every guest read prefix is a module route or a shell route (session, me, regions, ui, health, nav layout, identity).

A new scope, module or prefix on one side fails the test until the other side and the mapping are updated. Restacked on main in wave12 prep: the guest lists still agree exactly; the token lists agree under the documented TS-only scopes above.

No table, column, key or behaviour change.
