# N-020 - Load each page when its route opens

Status: draft. No migration, no contract change. Web only.

Every page loads its code when its route opens, not with the first bundle.

## What it does

- `App.tsx` declares every page with `React.lazy` + dynamic `import()`, so the initial bundle carries the shell and each route fetches its own chunk.
- Test setup (`test/setup.ts`, `pages/library.test.tsx`) adjusted for the lazy routes; no product change in the tests fix commit.

## Out of scope

- Changing any route or page content.
- Data-level prefetching.
