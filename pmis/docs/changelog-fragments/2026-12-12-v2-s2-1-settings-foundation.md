## feat: settings foundation — DS-11 tokens, shared components, the single Toggle (S2-1)

### Added
- DS-11 design tokens in `apps/web/src/styles/tokens.css` (light + dark) and the generated copy `design/tokens.css`: `--info` / `--infoBg` / `--infoInk`, `--lvl-0..3`, `--line-strong`, `--shadow-pop`.
- Shared components in `apps/web/src/components/ui/`: `Toggle` (the one switch, a button with `role="switch"`, carrying `lockedReason`, correct RTL and accessibility), `Switch` as a thin wrapper around `Toggle` only, plus `Badge`, `Button` (wraps the existing `.btn` system), `Chooser`, `Input`, `StatusChip`, `Toolbar`.
- UI tests pinning RTL, reduced-motion and high-contrast behaviour, and the DS-11 tokens in both themes.
- Live checklist `docs/reference/settings-ui-coverage.md` (foundation done; tab conversion owned by S2-2).
- i18n keys `ui.toggle_switch` / `ui.toggle_locked` (Arabic + English).

### Decisions
- One switch only: `Toggle` wins; the native-input `ui/Switch` from #1164 is not shipped (it behaved differently in RTL and accessibility). Old call sites keep working through the thin wrapper.
