# Default card width and headings in Settings > Dashboard (DB-R, part 2)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Display only. No grant, role, permission, visibility or audit change. The write rights, reason, If-Match and audit of Settings > Dashboard are those of F20 and are unchanged.

## Agreed
Card layout controls: default for all, per-user save, Reset, show/hide, arrows, width, sections. The per-user part was built in 1290 (see `dashboard-card-width-no-access.md`). That PR left out the default for all width and headings. This closes the gap.

## Built (migration 1365, contract 0.15.1365)
- Each tab of the global layout gains optional `half` (card codes shown at half width by default) and `sections` ({card code: heading}, at most 20, 1 to 60 characters).
- Validation reuses the rules of `order`/`hidden`: catalogue codes only, none twice. Done in `admin_save_dashboard_settings` by patching its stored text (idempotent, additive).
- Settings > Dashboard: per card a width toggle, left/right arrows on a half card (mirrored in Arabic) and a heading field, with the same hover hints and texts as the personal panel.
- Dashboard: `effectiveLayout` already honours `half` and `sections` of the global layout. A personal layout wins. Reset returns to this default.
- A tab saved without them behaves exactly as before (all cards full width, no headings).

## Not changed
Personal layout storage, templates, card data and the rights behind it.
