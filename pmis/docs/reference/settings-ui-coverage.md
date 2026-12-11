# Settings UI coverage — live checklist (S2-1 foundation)

The settings rebuild converts the settings pages onto one switch (Toggle),
one row shape and one save bar. This file is the checklist: every page is
either converted (struck off) or listed with the reason it is excepted.
S2-2 owns the conversion; this file only opens the list with the foundation.

## Foundation — done in S2-1

- [x] DS-11 tokens (`--info` / `--infoBg` / `--infoInk`, `--lvl-0..3`,
      `--line-strong`, `--shadow-pop`) in `apps/web/src/styles/tokens.css`
      (light + dark) and the generated copy `design/tokens.css`.
- [x] Shared components in `apps/web/src/components/ui/`: Toggle (the one
      switch, with `lockedReason`), Switch (thin wrapper around Toggle only),
      Badge, Button (wraps the existing `.btn` system — no second button
      system), Chooser, Input, StatusChip, Toolbar, plus `index.ts`.
- [x] UI tests pinning RTL, reduced-motion and high-contrast behaviour
      (`Toggle.test.tsx`, `tokens.test.ts`, `ui.test.tsx`).
- [x] i18n keys `ui.toggle_switch` / `ui.toggle_locked` (Arabic + English).

## Conversion — owned by S2-2 (SwitchRow + tabs)

- [ ] SwitchRow / ChangedBadge / SettingRow on top of Toggle.
- [ ] Screens tab rows converted (was #1390).
- [ ] Alerts tab rows converted (was #1391).
- [ ] Remaining tabs converted (was #1392).

## Excepted — never converted, by design

- Security tab: keeps its own controls, step-up checks and drafts; excluded
  from the SaveBar, the drafts and the change logging (see the original
  design). A page here is not "unconverted work", it is out of scope.
- Read-only pages and personal-appearance pages: no switch rows to convert;
  listed here when S2-2 inventories them.

## How to use this file

When a page is converted, strike it off here in the same PR that converts
it, with the tab and the section name. A page that is neither converted nor
excepted is missing work, not a quiet exception.
