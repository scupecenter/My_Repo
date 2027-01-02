# Owned design system (DS-4)

Presentation only. The interface is an owned design system over Radix primitives and
Tailwind, driven by ONE semantic token set (`styles/tokens.css`, mirrored to
`design/tokens.css` by `npm run sync:tokens`). It is neither Carbon nor Material as
they are, and `@carbon/react` is not installed. Colours, spacing, type sizes and
state meanings (done/open/wait/late/lock) are decided once in the tokens; screens
read the semantic layer only.

Two surfaces share that token set and differ only in geometry, density, radius and
shadow, selected with `data-surface`:

- Executive (`data-surface="executive"`): dashboard and reports. Soft corners
  (`--surface-radius-card` 12px), light card shadow, roomier padding and gaps.
- Operational (`data-surface="operational"`, also the `:root` default): registers,
  settings and forms. High density, precise borders, flatter cards.

The Dashboard is an executive surface inside this system, not an exception to it:
`page-dashboard` carries `data-surface="executive"` and is in the presentation scope
lists in `styles/carbon.css` (file name kept for the import) like every other screen.

Colour/identity profiles: seven `data-brand` designs — current, sapphire, executive,
field, obsidian, sahara and carbon. The carbon profile is a colour profile only
(Carbon g10 light / g100 dark, selectable in Settings > Identity & themes and My
profile, stored in `users.ui_brand` / `ui.identity`); it does not change the
component grammar above.

Preserved exactly:

- Every agreed feature and preference, including the advanced collective filter
  (UnifiedFilter), TableKit/TableStandard behaviour, sorting, filtering, pagination,
  row selection, columns and permissions.
- Full settings: design choice in Settings and My profile, light/dark, density and
  identity; status colours are never overridden by a surface.
- Arabic RTL and IBM Plex Sans Arabic with IBM Plex Sans for Latin: logical
  properties only (`inline-start/end`, `ms-/me-/ps-/pe-`, `text-start`), and Radix
  primitives receive the document `dir` so panels, tabs and switch thumbs mirror.
- Density: comfortable is the default (`DEFAULT_UI_DENSITY`); compact is optional.
  Stored table density (`comfortable|normal|compact`) and appearance density
  (`html[data-ui-density]`) keep their values and meaning.

Primitives in this folder: Button, IconButton, ButtonGroup, Input, SearchInput,
Select (Radix), Textarea, FormControl, Checkbox, CheckboxGroup, Radio/RadioGroup,
Switch (Radix), Toggle (Radix, the settings switch), Badge, CounterLabel, Label,
StatusChip, Token, Avatar, Breadcrumb, Pagination, Progress, Spinner, Skeleton,
Tooltip, Popover, Banner/Flash, Blankslate, Details, Toolbar, Chooser, Tabs
(Radix), SegmentedControl, Menu/Dropdown (Radix DropdownMenu), ActionList, Dialog
(Radix), Link, Heading/Text, VisuallyHidden, Table/THead/TBody/Tr/Th/Td and
`density.ts`. Select/Tabs/Menu/Switch keep the caller contracts they had before
Radix (option children and `target.value`, tab items and `onChange(id)`, menu items
and `onSelect`, `checked` and `target.checked`), so screens did not change.
Evidence: `radix.test.tsx`, `carbon.test.tsx`, `carbon-core.test.tsx`,
`carbon-foundation.test.tsx`, `styles/carbon.test.ts`, `styles/contrast.test.ts`.
