# Mobile role-aware companion interfaces (Master decision 557, items 104-117)

- New `interfaces` section in the Connect Mobile settings contract (all three
  copies: connectmobile core, web api, API zod) plus the Settings > Connect >
  Mobile screen: field, contractor, reviewer and executive interfaces, each
  off until an admin enables it, with tab order, start route, executive
  pulse, geofence QC and offline switches. Tab orders and start routes are
  confined to each role's own tabs; reviewer/executive offline is locked off
  (approvals online-only, executive pulse live-only).
- The shell resolves the interface automatically from role assignments and
  effective permissions (no manual picker): role bottom tabs, native start
  route, employee/connect switch enforcement in the native menu, heavy
  desktop routes (settings engine, roles, WBS, Gantt, P6, BOQ, tenders)
  blocked inside the native app, and the kill switch stopping the native app.
- Companion chrome over the existing Field, Portal, Approvals and Dashboard
  pages (no parallel screens), proprietary design tokens only.
- Push tap, deep-link (`appUrlOpen`) and Android back-button listeners wired
  in `apps/web/src/lib/mobile.ts` via `@capacitor/app`; push registration now
  runs from the shell while enabled. Narrow `GET /connect-mobile/interface`
  read (guest-readable) so a contractor guest learns their interface without
  the full settings state.
