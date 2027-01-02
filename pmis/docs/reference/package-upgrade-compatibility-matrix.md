# Package upgrade compatibility matrix

C5-4. One page for every package of the two Dependabot upgrade PRs, so each
staged upgrade (M5-11..M5-16) knows what it is upgrading, what can break,
and how to roll back. Updated with every stage: when a stage lands, its
rows move to **Test status: passed on `<stage PR>`**; nothing is marked
passed here until its stage PR is green on its own head. The "Live on
main" column and the "already at/beyond target on main" status below are
a live check of the `package.json` files on main (see below), not a
stage-pass claim: they only say the version already on main has reached
or passed the #3819/#3820 target, however it got there.

## Sources (verified live)

- Web upgrades (25 packages): #3819 — "chore(deps): bump the all-updates
  group in /pmis/apps/web with 25 updates" (closed, unmerged). "From" is
  the version on main at the time of that PR; the "Live on main" check below
  is against the main head this PR branched from.
- API upgrades (13 packages): #3820 — "chore(deps): bump the all-updates
  group in /pmis/apps/api with 13 updates" (closed, unmerged).
- Dependabot groups: M5-10 (PR #3918) split the single `all-updates` group
  into `patch-minor` plus one group per major, so each major gets its own PR.
  The "Owner PR" column follows those groups and the staging order in the
  M5-10..M5-16 specification: M5-11 patch/minor batch, M5-12 i18next 27,
  M5-13 React 19, M5-14 Tailwind 4, M5-15 NestJS 12, M5-16 dotenv 18 +
  jest-dom 8 + jsdom 31. Checked against the live
  `.github/dependabot.yml` on main: the API groups are `patch-minor`,
  `nestjs-major` and `dotenv-major`; the web groups are `patch-minor`,
  `react-major`, `i18next-major`, `tailwind-major`, `jest-dom-major` and
  `jsdom-major`; both ignore TypeScript `>=6`.
- TypeScript: decision 29 — TypeScript 7.0 is deferred until 7.1 stable
  (7.0 has no programmatic API and typescript-eslint is incompatible with
  it). TypeScript stays pinned on **5.9.3** and is ignored by Dependabot
  (`>=6`); its upgrade is a standalone PR of its own, never bundled with
  another major. There is no per-row TypeScript column in the tables
  below: the rule is simply that TypeScript stays 5.9.3 for every stage
  until that standalone PR lands.

## Live-on-main check (main a549ef9)

Every row below was checked against the live `package.json` files on
main `a549ef9ea609a58b52cf60a13b41dbb5b8210ed8`
(`pmis/apps/web/package.json` and `pmis/apps/api/package.json`); the
"Live on main" column is that check. This corrects the earlier check
against the branch-point main `490bead9`, which is no longer current:
since then, main has already reached or passed the #3819/#3820 target
for 15 of the 25 web rows (all 15 web patch/minor rows) plus the web
`@testing-library/jest-dom` 8 and `jsdom` 31 majors, and for the API
`vitest` and `dotenv` 18 rows. Those rows need no upgrade and are
marked "already at/beyond target on main" instead of pending. What is
still pending: web i18next 27, React 19 and Tailwind 4 (with their type
packages); API patch/minor rows, NestJS 12 and `@eslint/js` 10;
TypeScript deferred on both sides. M5-16 (dotenv 18 + jest-dom 8 +
jsdom 31) therefore has nothing left to build, and the remaining M5-11
patch/minor work is API-only.

## forwardRef check: local only, no CI job yet

`pmis/scripts/check-forward-ref.mjs` is run locally with
`npm run check:forward-ref` from `pmis/apps/web` (the script entry is in
that app's `package.json`). There is **no `forward-ref` CI job**: no
workflow on main (`ci.yml`, `security.yml`, `mobile-android.yml`,
`mobile-ios.yml`) runs this script, and this PR does not add one —
adding a workflow job needs a workflow-permission holder (the token
that built this PR was rejected with `403 Resource not accessible by
personal access token` on the workflow file). Until that job is wired,
the check is report-only and local; M5-13 cleans the pre-existing uses
and, once a CI job exists, flips it to `--strict`.

## Rollback

Every stage rolls back with one command: `git revert <merge commit of the
stage PR>` (then re-run the stage's tests). The merge commit does not exist
until the stage PR merges, so the table names the stage PR; the exact
command is recorded on the stage PR itself when it merges. No stage is
ever reverted by hand-editing a version number: a revert must also restore
the regenerated lockfile the stage produced.

## Web — #3819 (25 packages)

| Package | From | To | Live on main | Change | Breaking notes | Changelog / releases | Owner PR | Test status |
|---|---|---|---|---|---|---|---|---|
| @radix-ui/react-dialog | 1.3.1 | 1.3.3 | ^1.3.4 | patch | None expected (patch). | https://github.com/radix-ui/primitives/blob/main/packages/react/dialog/CHANGELOG.md | M5-11 | already at/beyond target on main |
| @radix-ui/react-hover-card | 1.2.1 | 1.2.3 | ^1.2.4 | patch | None expected (patch). | https://github.com/radix-ui/primitives/blob/main/packages/react/hover-card/CHANGELOG.md | M5-11 | already at/beyond target on main |
| @radix-ui/react-popover | 1.3.1 | 1.3.3 | ^1.3.4 | patch | None expected (patch). | https://github.com/radix-ui/primitives/blob/main/packages/react/popover/CHANGELOG.md | M5-11 | already at/beyond target on main |
| @radix-ui/react-tooltip | 1.4.1 | 1.4.3 | ^1.4.4 | patch | None expected (patch). | https://github.com/radix-ui/primitives/blob/main/packages/react/tooltip/CHANGELOG.md | M5-11 | already at/beyond target on main |
| @tanstack/react-query | 5.108.4 | 5.108.6 | ^5.108.7 | patch | None expected (patch). | https://github.com/TanStack/query/releases | M5-11 | already at/beyond target on main |
| @playwright/test | 1.64.1 | 1.65.2 | ^1.65.2 | minor | None expected (minor). | https://github.com/microsoft/playwright/releases | M5-11 | already at/beyond target on main |
| @vitejs/plugin-react | 6.1.2 | 6.3.1 | ^6.3.1 | minor | None expected (minor). | https://github.com/vitejs/vite-plugin-react/releases | M5-11 | already at/beyond target on main |
| autoprefixer | 10.7.0 | 10.7.1 | ^10.7.1 | patch | None expected (patch). | https://github.com/postcss/autoprefixer/releases | M5-11 | already at/beyond target on main |
| globals | 17.13.0 | 17.15.0 | ^17.15.0 | minor | None expected (minor). | https://github.com/sindresorhus/globals/releases | M5-11 | already at/beyond target on main |
| lucide-react | 1.61.0 | 1.88.0 | ^1.89.0 | minor | None expected (minor); icon names are additive in the 1.x line — review the release notes for renamed icons before merging. | https://github.com/lucide-icons/lucide/releases | M5-11 | already at/beyond target on main |
| msw | 3.0.7 | 3.0.9 | ^3.0.10 | patch | None expected (patch). | https://github.com/mswjs/msw/releases | M5-11 | already at/beyond target on main |
| postcss | 8.5.31 | 8.5.34 | ^8.5.34 | patch | None expected (patch). | https://github.com/postcss/postcss/releases | M5-11 | already at/beyond target on main |
| vite | 8.3.5 | 8.4.1 | ^8.4.2 | minor | None expected (minor). | https://github.com/vitejs/vite/releases | M5-11 | already at/beyond target on main |
| vitest | 5.0.5 | 5.1.2 | ^5.1.2 | minor | None expected (minor). | https://github.com/vitest-dev/vitest/releases | M5-11 | already at/beyond target on main |
| @testing-library/user-event | 14.6.8 | 14.6.14 | ^14.6.14 | patch | None expected (patch). | https://github.com/testing-library/user-event/releases | M5-11 | already at/beyond target on main |
| i18next | 26.5.10 | 27.2.11 | ^26.5.10 | **major** | Major: read the i18next 27 changelog and migration notes before building; check every `t()` call site the changelog names. Built together with react-i18next 18 in one stage. | https://github.com/i18next/i18next/releases | M5-12 | pending |
| react-i18next | 17.1.9 | 18.0.3 | ^17.1.9 | **major** | Major: built with i18next 27 in the same stage; read the react-i18next 18 changelog before building. | https://github.com/i18next/react-i18next/releases | M5-12 | pending |
| react | 18.3.1 | 19.3.1 | ^18.3.1 | **major** | Major: React 19 removes `forwardRef`, `defaultProps` on function components and string refs. The `check-forward-ref` script (`pmis/scripts/check-forward-ref.mjs`, run locally via `npm run check:forward-ref` in `pmis/apps/web`; there is no CI job for it yet — see above) reports the current uses; M5-13 cleans them before the upgrade and flips the check to `--strict` once it is wired into CI. | https://github.com/react/react/releases | M5-13 | pending |
| react-dom | 18.3.1 | 19.3.1 | ^18.3.1 | **major** | Major: upgraded with React 19 in the same stage; same removals as `react`. | https://github.com/react/react/releases | M5-13 | pending |
| @types/react | 18.3.31 | 19.3.3 | ^18.3.31 | **major** | Major: type package for React 19; upgraded with React 19 in the same stage. | https://github.com/DefinitelyTyped/DefinitelyTyped | M5-13 | pending |
| @types/react-dom | 18.3.7 | 19.3.0 | ^18.3.7 | **major** | Major: type package for React 19; upgraded with React 19 in the same stage. | https://github.com/DefinitelyTyped/DefinitelyTyped | M5-13 | pending |
| tailwindcss | 3.4.19 | 4.3.5 | ^3.4.19 | **major** | Major: run the official Tailwind 4 codemod, then review `tokens.css` by hand (the codemod does not cover it). Full e2e run after the stage. | https://github.com/tailwindlabs/tailwindcss/releases | M5-14 | pending |
| @testing-library/jest-dom | 7.0.1 | 8.0.0 | ^8.0.0 | **major** | Major: read the jest-dom 8 changelog before building; matcher renames, if any, must be fixed in the same stage. | https://github.com/testing-library/jest-dom/releases | M5-16 | already at/beyond target on main |
| jsdom | 29.1.1 | 31.0.1 | ^31.2.0 | **major** | Major: read the jsdom 31 changelog before building; the web unit tests run on jsdom, so the full unit suite is the gate for this row. | https://github.com/jsdom/jsdom/releases | M5-16 | already at/beyond target on main |
| typescript | 5.9.3 | 7.0.2 | ^5.9.3 | **major — deferred** | **Deferred by decision 29 until 7.1 stable.** Stays on 5.9.3, ignored by Dependabot (`>=6`). Its upgrade is a standalone PR of its own, never bundled. Do not build this row in any M5-11..M5-16 stage. | https://github.com/microsoft/TypeScript/releases | deferred — standalone PR after 7.1 | pending |

Note: the web `package.json` on main already carries `@eslint/js ^10.0.1`
(the same version #3820 targets for the API). #3819 does not list it, so
there is no web upgrade row for it — nothing to upgrade on the web side.
The API `@eslint/js` row is in the API table below.

## API — #3820 (13 packages)

| Package | From | To | Live on main | Change | Breaking notes | Changelog / releases | Owner PR | Test status |
|---|---|---|---|---|---|---|---|---|
| @aws-sdk/client-s3 | 3.1161.0 | 3.1185.0 | ^3.1161.0 | patch | None expected (patch). | https://github.com/aws/aws-sdk-js-v3/releases | M5-11 | pending |
| argon2 | 0.45.1 | 0.45.2 | ^0.45.1 | patch | None expected (patch). | https://github.com/ranisalt/node-argon2/releases | M5-11 | pending |
| mammoth | 1.13.0 | 1.13.1 | 1.13.0 | patch | None expected (patch). | https://github.com/mwilliamson/mammoth.js/releases | M5-11 | pending |
| sharp | 0.35.5 | 0.35.6 | ^0.35.5 | patch | None expected (patch). | https://github.com/lovell/sharp/releases | M5-11 | pending |
| @swc/core | 1.16.20 | 1.16.30 | ^1.16.20 | patch | None expected (patch). | https://github.com/swc-project/swc/releases | M5-11 | pending |
| @types/node | 26.6.6 | 26.6.11 | ^26.6.6 | patch | None expected (patch). | https://github.com/DefinitelyTyped/DefinitelyTyped | M5-11 | pending |
| vitest | 5.0.5 | 5.1.2 | ^5.1.2 | minor | Minor: **already at target on main** (`vitest ^5.1.2`). No upgrade to build for this row. | https://github.com/vitest-dev/vitest/releases | M5-11 | already at/beyond target on main |
| @nestjs/common | 11.2.8 | 12.6.3 | ^11.2.8 | **major** | Major: read the official NestJS 12 migration guide for every breaking change before building (mandatory step in the M5-15 specification). Built with the other two NestJS packages in one stage. | https://github.com/nestjs/nest/releases | M5-15 | pending |
| @nestjs/core | 11.2.8 | 12.6.3 | ^11.2.8 | **major** | Major: same stage and same guide as `@nestjs/common`. | https://github.com/nestjs/nest/releases | M5-15 | pending |
| @nestjs/platform-express | 11.2.8 | 12.6.3 | ^11.2.8 | **major** | Major: same stage and same guide as `@nestjs/common`. | https://github.com/nestjs/nest/releases | M5-15 | pending |
| dotenv | 16.6.1 | 18.0.10 | ^18.0.10 | **major** | Major: read the dotenv 18 changelog before building. | https://github.com/motdotla/dotenv/releases | M5-16 | already at/beyond target on main |
| @eslint/js | 9.39.5 | 10.0.1 | ^9.39.5 | **major** | Major: **no owner in M5-11..M5-16 and no major group for it in the live `.github/dependabot.yml`** (API major groups are only `nestjs-major` and `dotenv-major`), so Dependabot raises it as its own standalone PR, never bundled with another major; read the ESLint 10 changelog before building. Owner decision still owed. (Web already carries `@eslint/js ^10.0.1`; see the note above the API table.) | https://github.com/eslint/eslint/releases | unassigned — own PR | pending |
| typescript | 5.9.3 | 7.0.2 | ^5.9.3 | **major — deferred** | **Deferred by decision 29 until 7.1 stable** — same rule as the web row above. Stays on 5.9.3; standalone PR only. | https://github.com/microsoft/TypeScript/releases | deferred — standalone PR after 7.1 | pending |

## Rules for the stages

1. One stage, one PR, CI green on its own head — never two majors in one PR
   (the pile-up the M5-10 Dependabot split was built to end).
2. The lockfile is regenerated in every stage; a stage without a regenerated
   lockfile is not complete.
3. A full e2e run follows every major stage.
4. No hand upgrade of a single package outside Dependabot: it would fork
   the lockfile. If a row must move early, its Dependabot PR is regenerated
   instead.
5. TypeScript stays 5.9.3 until 7.1 (decision 29), for every stage, until
   the standalone TypeScript PR lands.
