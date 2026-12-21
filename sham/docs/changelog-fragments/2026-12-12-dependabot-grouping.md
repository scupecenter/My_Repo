## 2026-12-12: Dependabot grouping fixed first; TypeScript pinned out of auto-upgrade until 7.1 (M5-10)
**Settings change only — no package upgrades in this pull request**
- `.github/dependabot.yml`, which grouped everything into one `all-updates` group (one breaking major upgrade held back all the safe upgrades), was split into a `patch-minor` group (patch and minor upgrades that merge quickly) and an independent group for each major upgrade: NestJS 12 and dotenv 18 in the API, and React 19, i18next 27, Tailwind 4, jest-dom 8 and jsdom 31 in the web.
- TypeScript stays at 5.9.3 and is excluded from automatic upgrading (`ignore: typescript >=6`) until 7.1 stabilizes (no API in 7.0 and typescript-eslint is incompatible with it); the TypeScript upgrade is always its own standalone pull request and never merges with another major upgrade.
- The upgrades themselves come after this fix in M5-11..M5-16 in order, each stage its own pull request with green CI on the same head.
