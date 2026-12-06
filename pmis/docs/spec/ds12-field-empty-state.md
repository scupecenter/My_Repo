# DS-12: Field component in Settings and the Empty state pattern

Status: primitives built and used on two screens; the rest of Settings follows in batches (DS-4 gradual migration). Product: Telecom Site Delivery Workspace. No migration, API or permission change.

## Assumptions (no spec text was found in the repo or memory; the row title and the DS-4 stage list are the source)
- "Field" is the DS-4 stage after Input, Select/Combobox and Badge: one component for label, control, hint and error.
- "Empty state pattern" means one rule for the empty state of a Settings list, built on the existing `EmptyState` of `components/States.tsx`.
- Settings only for now; the security settings screens are not touched.

## Field
- `<Field label hint error required>` around ONE control element (input, select, `Input`, a chooser trigger).
- It passes `id`, `aria-describedby`, `aria-invalid` and `aria-required` to the control. A control that already has an `id` or a description keeps them (the description is extended).
- The error uses `role="alert"`. A required mark (*) is drawn and hidden from screen readers; the control carries `aria-required`.
- A row of several controls uses one Field per control.
- Value, events and test ids of the control do not change.

## Empty state (Settings lists)
- `SettingsEmpty`: title (what the list is for), hint (what to do), one action (add the first item). No illustration, no second button.
- A list with filters that match nothing uses `NoResults`, not this.

## Rollout
- Applied: forecast window (Field), setting changes list (SettingsEmpty, same test id `cc-empty`).
- Not applied: every other Settings row and list. Each is a mechanical change that keeps its test ids.

## Tests
`components/ui/field.test.tsx` (label, hint and error linking; an existing id and description are kept; the empty state), plus the existing tests of the two screens.

## Rollout batch 1
- Field: 13 single-control label rows in custom registers (4), dashboard settings (2), forecast method (1), health bands (2), outbound (2), SLA tasks panel (1), snapshot schedule (1). Control classes lose their own `mt-1` (Field adds it). Test ids unchanged.
- SettingsEmpty: 7 plain "none" lines (custom registers, matrix coverage, recycle bin, structure by template, system health jobs, workflow structure migration, form templates), same test ids.
- Left out on purpose: login, device code, support access, data reset and other security screens; the screens that the SL-11 select PRs (#1738, #1742, #1744) also edit, to avoid conflicts. Those follow after the SL-11 chain lands.
