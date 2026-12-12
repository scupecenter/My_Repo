# C5-12 — "Pin to My Day" (migration 10550, contract 0.15.10550)

## What it builds

- `GET /me/day/pins` (`MyDayPins`): the pins of the caller, in pin order, with the
  declared cap `pins_limit` and the `count`. `POST /me/day/pins` (`saveMyDayPins`)
  pins, unpins or reorders in one call (`op` add | remove | reorder) and answers the
  full pin list after the change.
- A pin is `(kind, ref_id, source_box)` — one pin per item per caller (the caller can
  pin the same item from two boxes only once; the kind only pins from the boxes that
  show it). The kinds and their boxes, all on the My Day page (M5-7,
  `/my-work/my-day`):
  - `task` from late / due_today — the task uuid; label `site_code task_code · name`;
    opens `/my-work`.
  - `approval` from awaiting / gate_decisions / pmo_approvals — the task uuid; the
    label of the task; `level_kind` review | approve; opens `/approvals`.
  - `notification` from inbox — the notification uuid; the title; opens `link`
    (else `/inbox`).
  - `daily_plan` from daily_plan — `YYYY-MM-DD:site_uuid`; the site code (and site
    name); opens `/my-work/daily-plan?date=<date>`.
  - `meeting` from meetings (the C5-13 box) — the register record uuid; the title;
    opens `/registers/meetings/records/<id>`.
  - `benefit_review` from benefit_reviews, `risk_escalation` from risk_escalations —
    the record uuid. Those two boxes have **no source on the server yet** (M5-7),
    so a pin of them resolves `resolved: false` with reason `no_source` and lights
    up the moment the source lands.
- Resolution: every pin is resolved on read under the caller's rights and region
  scope (tasks, approvals and daily-plan rows through the caller's sites view;
  approvals also through the actable rule and the admin path; notifications through
  the caller's own rows and the notification module/region visibility; meetings
  through the register-enabled + organiser/attendee rule). A pin whose item is gone,
  hidden by a lost right or region, or has no source yet comes back
  `resolved: false` with reason `gone` | `no_access` | `no_source` — never leaked,
  never silently dropped. An add whose target does not resolve is 422
  (`unknown_pin_target`); a duplicate add is idempotent (200, the existing pin).
- The cap: the admin setting `ui.features` section `my_day` gains `pins_limit`
  (integer 1–50, default 20) — Settings > Screens > Interface, next to the strip
  switch; validated closed like the other keys. The cap is enforced atomically at
  insert (the count is checked inside the write, under an advisory lock per user);
  an add at the cap is 422 (`pins_limit_reached`). Reorder takes the full new order
  and must match the caller's current set exactly, else 422.
- Tasks and PMO items share **one** pinned section and **one** pin order; every pin
  carries its source badge (`source_box`). One click unpins.
- No audit rows: pins are the caller's own personal prefs (the same as the sidebar
  and dashboard pins), not a change to shared rows.
- Web: `MyDayPinsSection` — the pinned section at the top of the My Day page,
  mounted there; `MyDayPinToggle` — the pin/unpin button on every pinnable item.
  Both are standalone: they mount only after M5-7 lands (the mount points are
  below). The section hides when the My Day strip is off. Responsive through the
  same web interface (mobile included).
- Tests: API (`my-day-pins.test.ts` — 401, the empty shape, add/resolve/idempotent
  duplicate/unpin, the 422s, isolation between users, reorder + the mismatch 422,
  the 21st pin at the cap of 20, the seed) and web (`myDayPinsSection.test.tsx` —
  pins in order with source badges and the count, unpin, reorder, the empty state).
  Existing seed expectations updated (`my-day.test.ts`, `ui-features.test.ts`).

## Mount points (in `MyDay.tsx`, after M5-7 lands)

- `<MyDayPinsSection />` directly under the page header (before the first box).
- `<MyDayPinToggle kind refId sourceBox />` on every pinnable item in the late,
  due_today, awaiting, followed (followed items pin as `task` from box `followed`),
  daily_plan, inbox, meetings, gate_decisions, pmo_approvals, benefit_reviews and
  risk_escalations boxes — one toggle per item, next to the item label.

## Stacking

Branches from main. **Merge after M5-7** (the My Day page that mounts the section).
The API, settings and components are complete and usable on their own before that.
The `ui.features` patch also applies cleanly if C5-13 (10560) lands first (its seed
and key-list variants are handled); only a further, unknown my_day patch would need
a rebase. The pins_limit check is inserted after the change_days block closes, not
after its out_of_range line (that line sits in an ELSIF branch — appending there
would only check pins_limit while change_days is out of range).
No deep link for a task pin: the task drawer opens from local state on `/my-work`
(no deep-link route exists), so a task pin opens `/my-work` like the page's own box
links do.
