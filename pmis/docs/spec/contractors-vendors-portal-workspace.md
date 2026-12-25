# Contractors/vendors portal workspace (carrier 2, migration 12730)

One task workspace for contractors and vendors in the existing web app and the
existing Android/iOS mobile shell. No second app and no internal/external
selector: one sign-in, and the account's company binding
(`external_portal_members`, written by carrier 1 invitations or the admin
door) routes it to `/portal` automatically (`Me.external_portal`). A portal
account is confined to the portal routes by the session guard
(`portal_only`); internal admin doors stay closed to it.

Everything is **off until activation**: `contractors_portal.enabled` and each
feature switch default `false` (Settings > Contractors > Portal card).
Automation (notifications through the central NotificationCenter) follows
`notify_enabled`, also off by default.

## Scope

- **Assigned, actually-started tasks only**: `task_instances` whose
  `external_party_id` is the member's company **and** that a live
  `external_assignments` row of this user opens (carrier 1, 12708: the task
  itself, or a live PO/WO order on the task site) **and** where work has
  actually started (`actual_start` set in an open state; a live PO/WO alone
  never opens access). Company membership alone shows nothing: a
  same-company user with no assignment, or an assigned user before the
  actual start, sees no task, document, proposal or related record, and
  withdrawing the actual start or suspending/closing the PO/WO closes the
  workspace again at once (`portal_task_visible` / `portal_order_visible`,
  forced RLS with self policies as defence in depth). The same predicates
  also require an active member of an active, unsuspended company while the
  portal is on (`portal_member_gate`), so the RLS policies inherit the whole
  gate and a suspended member/company satisfies neither the doors nor RLS
  through a live started assignment alone. Baseline is
  read-only in the portal.
- **Date proposals**: actual/forecast dates are proposed, never written
  directly. They enter internal approval (Contractors or Procurement edit;
  a portal member never decides, no self-approval). Approval writes
  `actual_start`/`actual_date` and the forecast
  (`planned_start`/`planned_date`) only; `baseline_date` is asserted
  unchanged in the same transaction.
- **Documents and photos**: the existing documents engine only
  (`document_slots`/`document_files`, StorageService clamd scan before store,
  `pending_rescan` quarantine blocks every download, EXIF capture date,
  `media_geo` GPS, versions, `sha256`). Signed download links store only the
  token hash and are re-checked at redemption (member active, company
  unsuspended, unexpired, unrevoked, file clean), so a suspension kills live
  links at once and revokes them.
- **Related records**: EntityRelated only (company anchor), classified as
  PO/WO, delivery, invoice, contract, task, snag or register, then filtered
  to the caller's visible scope (`portal_visible_scope`): only rows that
  are, or link to, an assigned actually-started task/PO/WO of this user.
  PO/WO rows carry the live 3-way match flags from FinanceControls (same
  logic, scoped to the visible orders).
- **Offline**: date proposals and document uploads may queue in the existing
  mobile sync queue. The queue is **not flushed** after the company/member
  is suspended or the named PO/WO has ended
  (`POST /portal/offline/flush-check`, mirrored locally in connectmobile),
  or when no live assignment with work actually started covers the user or
  the named PO/WO (`no_active_assignment`); refused actions stay queued as
  attention with the reason, and every write door re-checks server-side.

## Verified live state (2026-12-24) and the IPC split

- 3-Way Match exists (`FinanceControlsService`, GR-7) and is reused.
- IPC, RFI and submittal have **no register** in the live catalogue/API.
  Their switches exist and default off; related rows of those kinds are
  withheld while off. **IPC is split to a later carrier** so it never blocks
  this portal; when its register lands, only the switch and classification
  need to turn on.

## Carrier seam

Carrier 1 (gateway: invitation/onboarding/login) writes the same
`external_portal_members` table (or calls `portal_admin_set_member`) and the
company suspension door; this carrier owns the workspace, approval queue,
documents, related records and offline guard. A member row alone opens
nothing: the workspace also requires the active carrier 1 identity and a
live started assignment, so a direct admin binding without them sees an
empty workspace. Migration number 12730 must be
re-checked against the reservation registry before merge and renumbered if
taken.
