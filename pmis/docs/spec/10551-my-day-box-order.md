# C5-12 — Drag-and-drop reorder of the My Day boxes (migration 10551, contract 0.15.10551)

## What it builds

- `GET /me/day/prefs` (`MyDayPrefs`): the box order of the caller over the eleven
  box keys — `late`, `due_today`, `awaiting`, `followed`, `daily_plan`, `inbox`,
  `meetings` (the C5-13 box), `gate_decisions`, `pmo_approvals`, `benefit_reviews`,
  `risk_escalations`. `PUT /me/day/prefs` (`saveMyDayPrefs`) saves it. An empty
  list is the default order (the M5-7 page order, with `meetings` seventh, after
  `inbox`).
- The saved order is applied on every page load: saved boxes first (visible ones
  only), then every other visible box in default order. A hidden box keeps its
  saved place, so it comes back where it was when it is shown again. Unknown or
  duplicate keys are 422; more than eleven is 422. "Restore default order" sends
  an empty list.
- No change to any box logic or source: the order only changes where a box renders.
  The order is tied to the box show/hide keys of #954 (`ui.features` section
  `my_day.boxes`, M5-7) — the panel shows the visible boxes only.
- No audit rows: the box order is the caller's own personal pref, not a change to
  shared rows.
- Web: `lib/myDayBoxes.ts` — the keys, the default order, `applyBoxOrder` (saved
  first, then the rest in default order); `lib/usePointerReorder.ts` — drag by
  pointer events (mouse, touch and pen — touch drag works on mobile) with the up /
  down buttons as the keyboard alternative; `MyDayBoxOrderPanel` — the order panel
  near the page header, taking the visible boxes as a prop (it does not read the
  `ui.features` boxes section itself). Both are standalone: they mount only after
  M5-7 lands (the mount points are below).
- Tests: API (in `my-day-pins.test.ts` — save / read / restore-default, the
  validation 422s) and web (`myDayBoxOrderPanel.test.tsx` — the saved order, a
  move down keeping the hidden boxes in place, restore default) plus the pure
  helpers (`myDayBoxes.test.ts` — `applyBoxOrder`, `dragTargetIndex`, `moveItem`).

## Mount points (in `MyDay.tsx`, after M5-7 lands)

- `<MyDayBoxOrderPanel boxes={visibleBoxes} />` near the page header.
- The boxes render through `applyBoxOrder(order, visibleBoxes)` instead of the
  fixed M5-7 order, with `usePointerReorder` driving drag-and-drop on the box list.

## Stacking

Branches from main. **Merge after M5-7** (the My Day page that mounts the panel and
renders the boxes through the order). The API and components are complete and usable
on their own before that.
