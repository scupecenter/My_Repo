# PMO assignment in the system, print-only letter (12431)

Ahmed, 2026-12-19 (PMO cycle, 22 items / 5 carriers; this is the assignment item in carrier #3039).

- The assignment request reaches PMO as a Site Requests record (`request_kind = assignment_letter`, 0825).
- PMO chooses the executor from its agreed positions only: settings `pmo.assignment.settings`
  (`executor_position_codes`, default PMO Coordinator / PMO Analyst / Project Support;
  `issuer_position_codes`, default PMO Manager). Activation only: an admin edits the settings
  in the Settings registry and assigns the positions; no code after that.
- The chosen executor drafts the assignment inside the system (`drafting` -> `ready`); anyone
  else is refused in the database door, not only on the screen.
- PMO alone issues and uploads the assignment in the system (`issued`), the signed copy lands
  in the existing `assignment_letter` slot (`uploaded`, when `require_uploaded_copy` is on),
  and PMO alone closes the request (`closed`). Every transition is audited and notified
  centrally (`register_assigned`, `trip_letter_issued`).
- The printed letter is a print-only copy of the issued system record; there is no parallel
  paper path. The assignment fields change only through the doors (guard trigger).
- Doors: `GET/POST /field-trips/assignment/{id}` (+ `choose-executor`, `draft`, `issue`,
  `close`); web panel `PmoAssignmentPanel` in the field-trip section; EN/AR `pmoAssignment.*`.
- Tests: `apps/api/test/pmo-assignment-letter.test.ts` (settings/fields/doors, choose/draft/
  issue/upload/close, refusals for non-issuer, non-agreed executor and non-chosen drafter).

- Ahmed 08:44: PMO issues it, stamps it (stamp text, issuer position, time and fingerprint of
  the draft, all from the settings) and uploads it in the system; on close it returns to the
  site plan executed and closed. The three plan requests (vehicle, advance, assignment) are
  read together (`plan` in the assignment answer, plan-row dots green only when the assignment
  is closed); when all are complete the plan engineer and requester are notified to continue
  the plan (Progress Plan automation), through the specialist hub doors above.

- Ahmed 08:45-08:46: PMO issues, stamps and uploads in the system and the request closes by
  itself (`auto_close_on_issue_upload`, default on; with a required signed copy the upload
  closes it) - no separate manual close in the panel. It reflects in the plan item (dot
  green, returned executed and closed), the plan engineer is notified, and completion of the
  needs frees the plan to continue. Work type and reason come from the plan item
  (`visit_reason`, `origin_task_code`) with labels/templates in the settings (`work_types`).

- Ahmed 08:44-08:47 literal flow is the default: PMO issues, stamps and uploads in the
  system and the request closes by itself, returning to the site plan executed and
  closed; the letter is print-only. `require_uploaded_copy` defaults off (an admin may
  switch it on in the settings, and then the signed-copy upload closes it instead).
- The PMO fleet report (12429) carries live counters: `available_vehicles`,
  `reserved_vehicles` and trip `expenses` (count and total in the period).

- Assignment Hub (12432, Ahmed 2026-12-19 08:51): a PMO operational unit beside the
  Financial Hub and the Car Hub, with its own register view (assignment_letter
  records), screen (`/assignment-hub`) and request inbox. The PMO Dashboard is
  display-only; its cards open this hub for the work. Arrival of a request notifies
  the agreed PMO issuer positions centrally (trigger); every open item names its
  next owner, due date, SLA/escalation state (settings) and its Progress Plan,
  vehicle (Car Hub), advance (Financial Hub), project, site and engineer relations,
  with live fleet inventory counters and ledger expenses in the same answer.
  Automation is complete with no separate manual step and nothing dangling.

- Unified-request link (12528): plan approval generates the unified assignment
  request in `pmo_requests` (12526/12527); it generates/links exactly one
  `assignment_letter` record here, carrying `pmo_request_id` and `project_id`
  like vehicle/advance (unique per request, idempotent, cross-project refused).
  PMO works the one record in the Assignment Hub; choosing/drafting/issuing/
  uploading/closing move the unified request, and the close alone completes and
  locks it (`closed_pmo`), reflects on the plan (`pmo_cycle_reflect`) and
  notifies the plan engineer/requester. The 12527 doors
  (`submit_draft`/`approve`/`issue`/`close`) mirror onto the same record, so
  there is one assignment, no second register and no second engine. Settings:
  `pmo.assignment.settings.link_unified_request` (default on). Door:
  `POST /field-trips/assignment-link/{request_id}` (issuer, step-up,
  idempotent); the assignment answer carries `pmo_request_id`, `project_id`
  and `unified_request`. Guarded no-op on a tree without `pmo_requests` yet;
  fully live in the merge sequence (#1399 before #3039) and on fresh install
  (12528 sorts after 12527).

- Read perspective (audit fix, same carrier): one register, two perspectives,
  no project leakage. The central PMO perspective is the agreed
  issuer/executor positions; the project perspective is the record's own
  people (requester, plan engineer, chosen executor, issuer/closer) or a
  `permits_hse` viewer of the record's region. `pmo_assignment_json`,
  `pmo_assignment_plan_json`, `pmo_assignment_link_json` and the Assignment
  Hub counters/items all enforce it in the database (these SECURITY DEFINER
  readings bypass `register_records` RLS); everyone else is refused (403).
  The assignment record is born `requested` through the plan/link doors,
  never born issued/closed, and the link fields (`pmo_request_id`,
  `project_id`, `pmo_request_state`) are door-written only, so no direct
  register create/edit can move or close the unified request. A signed copy
  uploaded by a non-issuer only marks the record `uploaded`; PMO (issuer)
  alone closes. A vehicle booking linked to a unified vehicle request must
  belong to that request's site and project, and completes it only with a
  vehicle actually allocated by the PMO Car Dispatcher; the fleet report's
  booked days carry the same region filter as its by-project totals.
