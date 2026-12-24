# Settings deep links (C2-1)

- Every setting has a stable deep link, `/admin/settings/<group>/<section>#setting:<key>`,
  keyed by its registry key so it survives a rename or a move. Opening one scrolls to
  the setting and highlights it once (a static outline with reduced motion). Each
  setting row has a copy-link button; System Values rows are wired end to end, and the
  shared setting row (S2-2) renders the same button. A link to a setting the caller's
  role may not view shows a no-access notice and never the value. PMO settings use the
  same scheme with `pmo.*` keys; the PMO group itself lands with S2-4.
