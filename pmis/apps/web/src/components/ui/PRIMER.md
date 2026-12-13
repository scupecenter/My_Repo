# Adapted Primer foundation (lane 1)

Presentation only. The Primer method (simple, clear menus, tables, tabs, buttons, search
and density) is adapted onto the existing tokens and components; it replaces nothing.

Preserved exactly:

- Every agreed feature and preference, including the advanced collective filter
  (UnifiedFilter), TableKit/TableStandard behaviour, sorting, selection and permissions.
- Client identity and branding: the `data-brand` designs and sidebar hooks in
  `styles/tokens.css` are untouched; foundation classes read the same layer-2 tokens
  (`--card`, `--ink`, `--line`, `--accent`, `--hover`), so a brand re-skins them for free.
- Status colours: `--done/--open/--wait/--late/--lock` and `--state-*` are never
  overridden here; StatusChip keeps using them.
- Arabic RTL and Cairo: logical properties only (`inline-start/end`, `ms-/me-/ps-/pe-`,
  `text-start`), the existing `--font` (Cairo first) and `html[lang=ar]` line height.
- Google Maps / OSM and all data, API, permission and settings values: no API, schema,
  migration or stored setting is added, renamed or rewritten by this lane.
- Density: comfortable is the default (`DEFAULT_UI_DENSITY`); compact is optional.
  Existing stored values keep their meaning — table density
  (`comfortable|normal|compact`, Settings > Display, default comfortable) and appearance
  density (`html[data-ui-density]`) are only mapped to foundation spacing, never rewritten.

Primitives in this folder: Button, Input, SearchInput, Badge, StatusChip, Switch,
Toolbar, Chooser (existing) plus Tabs, Menu, Dialog, Table/THead/TBody/Tr/Th/Td and
`density.ts` (new). Screens adopt them lane by lane; no screen is converted in lane 1,
so nothing can lose a feature here. Evidence: `primer.test.tsx` plus the existing
ui/stage2/chooser and styles contrast suites in CI.
