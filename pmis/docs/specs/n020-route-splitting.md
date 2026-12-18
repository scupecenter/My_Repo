# N-020 - Load each page when its route opens

Status: implemented. No migration, no contract change. Web only.

Every page loads its code when its route opens, not with the first bundle.

## What it does

- `App.tsx` declares the staff-shell and secondary pages with `React.lazy` + dynamic `import()`, so each such route fetches its own chunk when it opens. The boot-path screens (login, session gates, shell, home, guest portal, change password, invite acceptance, employee id, forgot/reset password, pending assignment) and the announcement pop-up stay in the entry chunk, never lazy: first paint and the session gate never wait on a chunk (the union with main's boot-path rule). The engines hub, connect acceptance and the mock M365 screens are lazy inside the Routes skeleton boundaries.
- The Arabic i18n catalogue loads as its own chunk when Arabic is the chosen language (`ensureLocale` in `i18n/index.ts`, awaited in `main.tsx` before first render); English is the fallback and stays in the entry. Tests register the Arabic bundle synchronously in `test/setup.ts`.
- `guestAssignment` lives in `lib/guestAssignment.ts` so the guest-or-staff gate never pulls the portal chunk into the entry.
- Test setup (`test/setup.ts`, `test/utils.tsx`, `test/queryClients.ts`) tears down every renderApp QueryClient after each test (cancel, clear, flush), so no query timer can fire after the jsdom environment is gone.

## Out of scope

- Changing any route or page content.
- Data-level prefetching.
- Splitting the English catalogue by namespace; it is the fallback every screen may need.
