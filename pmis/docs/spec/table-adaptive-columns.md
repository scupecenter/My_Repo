# Adaptive table columns and RTL (N-036)

- Every table cell has a 4.5rem minimum width and wraps long words (`styles/index.css`). The row-number column is exempt.
- A table inside a scroll wrapper fills it and scrolls sideways when wider.
- Direction uses logical sides only (`ms/me/ps/pe/text-start/end`). The source test `styles/rtlLogical.test.ts` fails if a component adds `ml/mr/pl/pr/text-left/text-right`.
- No setting, no API.
