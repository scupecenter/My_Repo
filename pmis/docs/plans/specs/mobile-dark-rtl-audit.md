# Dark mode, contrast and Arabic (RTL) check of the mobile work (#2376 to #2410)

Source audit, no render.
Dark mode and contrast: the new CSS uses only theme variables (`--line`, `--mute`; the hex values are fallbacks inside `var()` that never apply because the tokens exist). `--mute` on `--card`, `--bg` and `--hover` is checked in both themes by styles/contrast.test.ts, so the 11px labels on cards pass. No hard-coded colour was added.
RTL: the new CSS and class names use logical properties (`padding-inline`, `text-align: start`, `inset`, `ms-`, `end-`). A scan of the whole diff against main finds no `ml-`, `mr-`, `pl-`, `pr-`, `left`, `right`, `text-left`, `text-right` or rotate. Calendar grids keep `dir="ltr"` on purpose (existing). A scan of the app finds no physical-direction Tailwind class outside tests.
Added: a static guard test (mobileCssGuard.test.ts) so later edits keep both properties.
No gap needing a code change was found. Not verified: a rendered check in dark mode and in Arabic.
