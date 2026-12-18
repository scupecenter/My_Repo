# Carbon foundation

Presentation only. IBM Carbon is the interface foundation for dense enterprise data:
DataTable rows (comfortable 48px, compact 32px), buttons (24/32/40/48px), overflow
menus and action lists (40px items), bottom-border text fields (40px), tabs and
content switchers, tags, tiles and square corners, on the existing semantic tokens
and components. It replaces the former foundation; no feature is removed.

Colour/identity profiles: seven `data-brand` designs — current, sapphire, executive,
field, obsidian, sahara and carbon. The carbon profile (owner decision 2026-12-18,
migration 9982) is Carbon g10 in light and g100 in dark, selectable wherever the other
designs are (Settings > Identity & themes, My profile) and stored in the same
`users.ui_brand` / `ui.identity` values; stored primer values move to carbon in
migration 9982 and read as carbon in the web and API clients, so no choice is lost.

Preserved exactly:

- The Dashboard: outside the Carbon foundation scope entirely. Its layout, cards,
  charts, pipeline, tabs, buttons, menus, display and every feature keep their own
  design and presentation exactly as they are; no Carbon rule scopes to
  `page-dashboard` (guarded by `styles/carbon.test.ts`).
- Every agreed feature and preference, including the advanced collective filter
  (UnifiedFilter), TableKit/TableStandard behaviour, sorting, filtering, pagination,
  row selection, columns and permissions.
- Full settings: design choice in Settings and My profile, light/dark, density and
  identity; status colours are never overridden.
- Arabic RTL and IBM Plex Sans Arabic with IBM Plex Sans for Latin: logical
  properties only (`inline-start/end`, `ms-/me-/ps-/pe-`, `text-start`).
- Density: comfortable is the default (`DEFAULT_UI_DENSITY`); compact is optional.
  Stored table density (`comfortable|normal|compact`) and appearance density
  (`html[data-ui-density]`) keep their values and meaning.

Primitives in this folder: Button, IconButton, ButtonGroup, Input, SearchInput,
Select, Textarea, FormControl, Checkbox, CheckboxGroup, Radio/RadioGroup, Switch,
Badge, CounterLabel, Label, StatusChip, Token, Avatar, Breadcrumb, Pagination,
Progress, Spinner, Skeleton, Tooltip, Popover, Banner/Flash, Blankslate, Details,
Toolbar, Chooser, Tabs, SegmentedControl, Menu, ActionList, Dialog, Link,
Heading/Text, VisuallyHidden, Table/THead/TBody/Tr/Th/Td and `density.ts`.
Evidence: `carbon.test.tsx`, `carbon-core.test.tsx`, `carbon-foundation.test.tsx`,
`styles/carbon.test.ts`, `styles/contrast.test.ts` and the e2e Carbon screenshots.
