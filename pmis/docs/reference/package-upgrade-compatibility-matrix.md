# Package upgrade compatibility matrix

C5-4. One page for every package of the two Dependabot upgrade PRs, so each
staged upgrade (M5-11..M5-16) knows what it is upgrading, what can break,
and how to roll back. Updated with every stage: when a stage lands, its
rows move to **Test status: passed on `<stage PR>`**; nothing is marked
passed here until its stage PR is green on its own head.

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
  jest-dom 8 + jsdom 31.
- TypeScript: decision 29 — TypeScript 7.0 is deferred until 7.1 stable
  (7.0 has no programmatic API and typescript-eslint is incompatible with
  it). TypeScript stays pinned on **5.9.3** and is ignored by Dependabot
  (`>=6`); its upgrade is a standalone PR of its own, never bundled with
  another major. The "TS allowed" column is therefore 5.9.3 for every row
  until that standalone PR lands.

## Live-on-main check (main 490bead9)

Every "From" version below was checked against the live `package.json` on
main. All match except one: the API already carries `vitest ^5.1.2`, the
#3820 target, so that row is already at its target on main and needs no
upgrade — it is marked as such instead of being listed as pending work.

## Rollback

Every stage rolls back with one command: `git revert <merge commit of the
stage PR>` (then re-run the stage's tests). The merge commit does not exist
until the stage PR merges, so the table names the stage PR; the exact
command is recorded on the stage PR itself when it merges. No stage is
ever reverted by hand-editing a version number: a revert must also restore
the regenerated lockfile the stage produced.

## Web — #3819 (25 packages)

| Package | From | To | Change | Breaking notes | Changelog / releases | Owner PR | Test status |
|---|---|---|---|---|---|---|---|
| @radix-ui/react-dialog | 1.3.1 | 1.3.3 | patch | None expected (patch). | https://github.com/radix-ui/primitives/blob/main/packages/react/dialog/CHANGELOG.md | M5-11 | pending |
| @radix-ui/react-hover-card | 1.2.1 | 1.2.3 | patch | None expected (patch). | https://github.com/radix-ui/primitives/blob/main/packages/react/hover-card/CHANGELOG.md | M5-11 | pending |
| @radix-ui/react-popover | 1.3.1 | 1.3.3 | patch | None expected (patch). | https://github.com/radix-ui/primitives/blob/main/packages/react/popover/CHANGELOG.md | M5-11 | pending |
| @radix-ui/react-tooltip | 1.4.1 | 1.4.3 | patch | None expected (patch). | https://github.com/radix-ui/primitives/blob/main/packages/react/tooltip/CHANGELOG.md | M5-11 | pending |
| @tanstack/react-query | 5.108.4 | 5.108.6 | patch | None expected (patch). | https://github.com/TanStack/query/releases | M5-11 | pending |
| @playwright/test | 1.64.1 | 1.65.2 | minor | None expected (minor). | https://github.com/microsoft/playwright/releases | M5-11 | pending |
| @vitejs/plugin-react | 6.1.2 | 6.3.1 | minor | None expected (minor). | https://github.com/vitejs/vite-plugin-react/releases | M5-11 | pending |
| autoprefixer | 10.7.0 | 10.7.1 | patch | None expected (patch). | https://github.com/postcss/autoprefixer/releases | M5-11 | pending |
| globals | 17.13.0 | 17.15.0 | minor | None expected (minor). | https://github.com/sindresorhus/globals/releases | M5-11 | pending |
| lucide-react | 1.61.0 | 1.88.0 | minor | None expected (minor); icon names are additive in the 1.x line — review the release notes for renamed icons before merging. | https://github.com/lucide-icons/lucide/releases | M5-11 | pending |
| msw | 3.0.7 | 3.0.9 | patch | None expected (patch). | https://github.com/mswjs/msw/releases | M5-11 | pending |
| postcss | 8.5.31 | 8.5.34 | patch | None expected (patch). | https://github.com/postcss/postcss/releases | M5-11 | pending |
| vite | 8.3.5 | 8.4.1 | minor | None expected (minor). | https://github.com/vitejs/vite/releases | M5-11 | pending |
| vitest | 5.0.5 | 5.1.2 | minor | None expected (minor). | https://github.com/vitest-dev/vitest/releases | M5-11 | pending |
| @testing-library/user-event | 14.6.8 | 14.6.14 | patch | None expected (patch). | https://github.com/testing-library/user-event/releases | M5-11 | pending |
| i18next | 26.5.10 | 27.2.11 | **major** | Major: read the i18next 27 changelog and migration notes before building; check every `t()` call site the changelog names. Built together with react-i18next 18 in one stage. | https://github.com/i18next/i18next/releases | M5-12 | pending |
| react-i18next | 17.1.9 | 18.0.3 | **major** | Major: built with i18next 27 in the same stage; read the react-i18next 18 changelog before building. | https://github.com/i18next/react-i18next/releases | M5-12 | pending |
| react | 18.3.1 | 19.3.1 | **major** | Major: React 19 removes `forwardRef`, `defaultProps` on function components and string refs. The `check-forward-ref` script (`pmis/scripts/check-forward-ref.mjs`, `forward-ref` CI job) reports the current uses; M5-13 cleans them before the upgrade and flips the job to `--strict`. | https://github.com/react/react/releases | M5-13 | pending |
| react-dom | 18.3.1 | 19.3.1 | **major** | Major: upgraded with React 19 in the same stage; same removals as `react`. | https://github.com/react/react/releases | M5-13 | pending |
| @types/react | 18.3.31 | 19.3.3 | **major** | Major: type package for React 19; upgraded with React 19 in the same stage. | https://github.com/DefinitelyTyped/DefinitelyTyped | M5-13 | pending |
| @types/react-dom | 18.3.7 | 19.3.0 | **major** | Major: type package for React 19; upgraded with React 19 in the same stage. | https://github.com/DefinitelyTyped/DefinitelyTyped | M5-13 | pending |
| tailwindcss | 3.4.19 | 4.3.5 | **major** | Major: run the official Tailwind 4 codemod, then review `tokens.css` by hand (the codemod does not cover it). Full e2e run after the stage. | https://github.com/tailwindlabs/tailwindcss/releases | M5-14 | pending |
| @testing-library/jest-dom | 7.0.1 | 8.0.0 | **major** | Major: read the jest-dom 8 changelog before building; matcher renames, if any, must be fixed in the same stage. | https://github.com/testing-library/jest-dom/releases | M5-16 | pending |
| jsdom | 29.1.1 | 31.0.1 | **major** | Major: read the jsdom 31 changelog before building; the web unit tests run on jsdom, so the full unit suite is the gate for this row. | https://github.com/jsdom/jsdom/releases | M5-16 | pending |
| typescript | 5.9.3 | 7.0.2 | **major — deferred** | **Deferred by decision 29 until 7.1 stable.** Stays on 5.9.3, ignored by Dependabot (`>=6`). Its upgrade is a standalone PR of its own, never bundled. Do not build this row in any M5-11..M5-16 stage. | https://github.com/microsoft/TypeScript/releases | deferred — standalone PR after 7.1 | pending |

Note: the web `package.json` on main already carries `@eslint/js ^10.0.1`
(the same version #3820 targets for the API). #3819 does not list it, so
there is no web upgrade row for it — nothing to upgrade on the web side.
The API `@eslint/js` row is in the API table below.

## API — #3820 (13 packages)

| Package | From | To | Change | Breaking notes | Changelog / releases | Owner PR | Test status |
|---|---|---|---|---|---|---|---|
| @aws-sdk/client-s3 | 3.1161.0 | 3.1185.0 | patch | None expected (patch). | https://github.com/aws/aws-sdk-js-v3/releases | M5-11 | pending |
| argon2 | 0.45.1 | 0.45.2 | patch | None expected (patch). | https://github.com/ranisalt/node-argon2/releases | M5-11 | pending |
| mammoth | 1.13.0 | 1.13.1 | patch | None expected (patch). | https://github.com/mwilliamson/mammoth.js/releases | M5-11 | pending |
| sharp | 0.35.5 | 0.35.6 | patch | None expected (patch). | https://github.com/lovell/sharp/releases | M5-11 | pending |
| @swc/core | 1.16.20 | 1.16.30 | patch | None expected (patch). | https://github.com/swc-project/swc/releases | M5-11 | pending |
| @types/node | 26.6.6 | 26.6.11 | patch | None expected (patch). | https://github.com/DefinitelyTyped/DefinitelyTyped | M5-11 | pending |
| vitest | 5.0.5 | 5.1.2 | minor | **Already at target on main**: the API `package.json` on main already carries `vitest ^5.1.2`. No upgrade to build for this row. | https://github.com/vitest-dev/vitest/releases | M5-11 | already at target |
| @nestjs/common | 11.2.8 | 12.6.3 | **major** | Major: read the official NestJS 12 migration guide for every breaking change before building (mandatory step in the M5-15 specification). Built with the other two NestJS packages in one stage. | https://github.com/nestjs/nest/releases | M5-15 | pending |
| @nestjs/core | 11.2.8 | 12.6.3 | **major** | Major: same stage and same guide as `@nestjs/common`. | https://github.com/nestjs/nest/releases | M5-15 | pending |
| @nestjs/platform-express | 11.2.8 | 12.6.3 | **major** | Major: same stage and same guide as `@nestjs/common`. | https://github.com/nestjs/nest/releases | M5-15 | pending |
| dotenv | 16.6.1 | 18.0.10 | **major** | Major: read the dotenv 18 changelog before building. | https://github.com/motdotla/dotenv/releases | M5-16 | pending |
| @eslint/js | 9.39.5 | 10.0.1 | **major** | Major: **no owner in M5-11..M5-16 and no Dependabot group in M5-10** — same position as the web `@eslint/js` row above. Rule 3 (safest): its own standalone Dependabot PR, never bundled with another major; read the ESLint 10 changelog before building. Owner decision still owed. | https://github.com/eslint/eslint/releases | unassigned — own PR | pending |
| typescript | 5.9.3 | 7.0.2 | **major — deferred** | **Deferred by decision 29 until 7.1 stable** — same rule as the web row above. Stays on 5.9.3; standalone PR only. | https://github.com/microsoft/TypeScript/releases | deferred — standalone PR after 7.1 | pending |

## Rules for the stages

1. One stage, one PR, CI green on its own head — never two majors in one PR
   (the pile-up the M5-10 Dependabot split was built to end).
2. The lockfile is regenerated in every stage; a stage without a regenerated
   lockfile is not complete.
3. No upgrade while the merge freeze is in force; a full e2e run follows
   every major stage.
4. No hand upgrade of a single package outside Dependabot: it would fork
   the lockfile. If a row must move early, its Dependabot PR is regenerated
   instead.
5. TypeScript stays 5.9.3 until 7.1 (decision 29). The "TS allowed" column
   is 5.9.3 for every row until the standalone TypeScript PR lands.
