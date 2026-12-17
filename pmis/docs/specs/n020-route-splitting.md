# N-020 - Load each page when its route opens

Status: implemented. No migration, no contract change. Web only.

Every page loads its code when its route opens, not with the first bundle.

## What it does

- `App.tsx` declares every page with `React.lazy` + dynamic `import()`, so the initial bundle carries the shell plumbing and each route fetches its own chunk. The staff shell, guest portal, engines hub, secondary auth screens (forgot/reset password, invite and connect acceptance, employee id, change password, pending assignment), the mock M365 screens and the announcement pop-up are lazy too; only Login stays in the entry chunk, because /login is the first paint the LCP budget measures.
- The Arabic i18n catalogue loads as its own chunk when Arabic is the chosen language (`ensureLocale` in `i18n/index.ts`, awaited in `main.tsx` before first render); English is the fallback and stays in the entry. Tests register the Arabic bundle synchronously in `test/setup.ts`.
- `guestAssignment` lives in `lib/guestAssignment.ts` so the guest-or-staff gate never pulls the portal chunk into the entry.
- Test setup (`test/setup.ts`, `test/utils.tsx`, `test/queryClients.ts`) tears down every renderApp QueryClient after each test (cancel, clear, flush), so no query timer can fire after the jsdom environment is gone.

## Out of scope

- Changing any route or page content.
- Data-level prefetching.
- Splitting the English catalogue by namespace; it is the fallback every screen may need.
