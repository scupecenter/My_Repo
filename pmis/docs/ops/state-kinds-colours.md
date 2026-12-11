# State kinds and colours — L4-4 (v2 wave 0)

Base item #1505. Migrations 10021 (kind column) + 10022 (colour overrides). Contract 0.15.10021 / 0.15.10022.

## The reconciliation (decision 23, م-11)

Main knew five kinds, inferred from the value name only: `open | wait | done | late | lock`
(`stateKind.ts`, `suggestKind()`). #1505 assumed seven, stored:
`open | progress | waiting | done | late | rejected | neutral`.

The stored kind is the **closed eight**:

| kind | meaning | default tone |
|---|---|---|
| `open` | not started / submitted | blue |
| `progress` | in progress / started | teal |
| `waiting` | pending / waiting / in review | amber |
| `done` | approved / closed / complete | green |
| `late` | overdue / expired | red |
| `rejected` | rejected / void / cancelled / failed | orange |
| `neutral` | no meaning | grey (na) |
| `lock` | frozen / locked / draft | grey (lock) |

`lock` stays as an eighth kind: dropping it would erase the frozen-state signal and its colour;
dropping the seven would keep the rejected/late colour conflation (main inferred both as `late`).

Migration 10021 backfills `list_values.kind` from the names with the same precedence as
`suggestKind()` (rejected → done → late → lock → waiting → progress → open, else neutral).
In particular `wait` → `waiting`, values main inferred as `lock` stay `lock`, and the rejected
words (rejected/void/cancelled/failed) are re-inferred as `rejected` instead of `late`.

## Where the kind lives

- `list_values.kind` (10021, CHECK over the eight, default `neutral`). `admin_save_list_value`
  accepts `kind`, validates it, stores it on create and update, and audits it via `list_value_json`.
  The TPL-LISTVALUES template columns gain the kind column, so the kind round-trips through import.
- Web: `apps/web/src/lib/stateKind.ts` — `STATE_KINDS`, `KIND_TONE`, `PMO_KIND_TONE`,
  `KIND_ICON`, `suggestKind()` (suggestion only, never applied silently), `normalizeKind()`
  (old `wait` → `waiting`), `resolveKindTone(kind, overrides)`, `textOn(hex)`.
- Web step 3b: Settings > Registers > Lists shows the kind column (chip: icon + label + tone) and
  the value dialog has a kind select that defaults to the `suggestKind()` suggestion from the label
  until the user picks one. The select is wired to the same `suggestKind()` the backfill used.

## Colour overrides (م-12, م-13)

Setting `state_kinds.colours` (10022, guarded key). One object keyed by kind, each value a colour
`#rrggbb` or `null` (null = the shared default tone). The eight base kinds default to `null`;
the ten PMO kinds default to their named colours (P4-4, below).

- Read: `state_kind_colours_json()` — any signed-in user (state chips are drawn on every screen).
- Save: `admin_save_state_kind_colours()` — System Admin, reason, step-up, If-Match version,
  audit `state_kind_colours_update`. Unknown kind → field error; a colour that is not `#rrggbb`
  or null → field error; saving the same values → 409.
- `state_kind_colour(kind)` — the effective override for one kind (null = default).
- API: `GET/PUT /settings/state-kind-colours` (`StateKindColoursService/Controller`,
  `admin.settings` edit right at the service door).
- Web: Settings > Registers > State colours (`StateKindColours.tsx`) — one row per kind with
  its icon, its label, a live preview chip, a colour picker, and a reset-to-default button.
  `useStateKindColours()` / `useSaveStateKindColours()` in `apps/web/src/api/stateKindColours.ts`.

## Accessibility (م-13) — a kind is never colour alone

Every chip carries an icon (`KIND_ICON`) and a text label. The tones keep at least 3:1 against
the land in both themes (`--state-*-bg/fg` in `tokens.css`; `rejected` uses the orange ramp,
added by this PR in light and dark, wired through `tailwind.config.js`). An override is a single
background hex; `textOn()` picks dark ink on light colours and light ink on dark ones
(relative luminance, WCAG) so the text stays at 4.5:1. Dark mode: the same tokens flip with the
theme — an override hex does not flip, so it is the author's responsibility to pick a colour
that reads in both themes; the preview chip shows it as-is.

## PMO kinds (P4-4)

The ten named PMO kinds live in the colours map and in `stateKind.ts` (`PMO_STATE_KINDS`,
`PMO_KIND_TONE`) — the stored `kind` column holds only the eight base kinds.

| PMO kind | default colour | base tone |
|---|---|---|
| `pmo_on_track` (project health on-track) | `#157347` | done |
| `pmo_at_risk` (project health at-risk) | `#9a6a00` | waiting |
| `pmo_late` (project health late) | `#b42318` | late |
| `pmo_gate_pass` (gate outcome pass) | `#157347` | done |
| `pmo_gate_conditional` (gate outcome conditional) | `#9a6a00` | waiting |
| `pmo_gate_kill` (gate outcome kill) | `#5b21b6` | rejected |
| `pmo_risk_low` | `#157347` | done |
| `pmo_risk_medium` | `#9a6a00` | waiting |
| `pmo_risk_high` | `#b42318` | late |
| `pmo_risk_critical` | `#7a1f1f` | late |

## Open points

- The PMO objects themselves (project/baseline/gate/benefit/contract/risk) do not exist on main yet;
  the PMO kinds are colours and constants only until the PMO work lands (L4-2 hooks, P4-2/P4-3).
- The `state_kinds.colours` save door is System Admin in SQL; a settings-edit delegate passes the
  service door (`admin.settings` edit) but the SQL door refuses until the delegate check is mapped
  in SQL — the same limitation as the other settings doors, to be opened with the PMO work.
