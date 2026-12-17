# Adapted Primer foundation

Presentation only. The Primer method (simple, clear menus, tables, tabs, buttons, search
and density) is adapted onto the existing tokens and components; it replaces nothing.

Colour/identity profiles: seven `data-brand` designs — current, sapphire, executive, field,
obsidian, sahara and primer. The primer profile (owner decision 2026-12-13, migration 9667)
is a GitHub-like neutral identity in both themes: grey canvas and sidebar with white cards
in light, near-black canvas and sidebar in dark, a blue accent/link and a green primary
action (`--primary`; every other design keeps `--primary` equal to its accent, so its
primary button is unchanged). It is selectable wherever the other designs are
(Settings > Identity & themes, My profile) and stored in the same `users.ui_brand` /
`ui.identity` values; stored `sham` design values move to `sapphire` in migration 9731.

Preserved exactly:

- Every agreed feature and preference, including the advanced collective filter
  (UnifiedFilter), TableKit/TableStandard behaviour, sorting, selection and permissions.
- Client identity and branding: the six existing `data-brand` designs and sidebar hooks in
  `styles/tokens.css` are untouched; foundation classes read the same layer-2 tokens
  (`--card`, `--ink`, `--line`, `--accent`, `--hover`), so a brand re-skins them for free.
- Status colours: `--done/--open/--wait/--late/--lock` and `--state-*` are never
  overridden here; StatusChip keeps using them.
- Arabic RTL and Cairo: logical properties only (`inline-start/end`, `ms-/me-/ps-/pe-`,
  `text-start`), the existing `--font` (Cairo first) and `html[lang=ar]` line height.
- Google Maps / OSM and all data, API, permission and settings values: the only schema
  change is migration 9667 widening the allowed design names to include `primer`.
- Luxury look: the existing shadows, radii and type scale are unchanged; the foundation
  only sizes and spaces the primitives below.
- Density: comfortable is the default (`DEFAULT_UI_DENSITY`); compact is optional.
  Existing stored values keep their meaning — table density
  (`comfortable|normal|compact`, Settings > Display, default comfortable) and appearance
  density (`html[data-ui-density]`) are only mapped to foundation spacing, never rewritten.

Primitives in this folder (Primer core, adapted): Button, IconButton, ButtonGroup, Input,
SearchInput, Select, Textarea, FormControl, Checkbox, CheckboxGroup, Radio/RadioGroup,
Switch, Badge, CounterLabel, Label, StatusChip, Token, Avatar (the existing generated
avatar, re-exported), Breadcrumb, Pagination, Progress, Spinner, Skeleton, Tooltip,
Popover, Banner/Flash, Blankslate, Details, Toolbar, Chooser (existing), Tabs,
SegmentedControl, Menu, ActionList, Dialog, Link, Heading/Text, VisuallyHidden,
Table/THead/TBody/Tr/Th/Td and `density.ts`. Shared lengths live in the `--ui-*` tokens
(control heights, focus ring, layering `--ui-z-*`, motion, icon/avatar sizes, density
spacing); colours stay in the layer-2 tokens of each design. Screens adopt the primitives
lane by lane; no screen is converted here, so nothing can lose a feature. Shell/top/side
menus, Dashboard/tables and Connect/mobile adopt this foundation in their own carriers.
Evidence: `primer.test.tsx`, `primer-core.test.tsx`, `primer-foundation.test.tsx` plus the
existing ui/stage2/chooser and styles contrast suites in CI.
