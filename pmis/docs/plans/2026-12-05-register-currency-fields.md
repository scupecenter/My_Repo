# Register currency fields (migration 4223)

## Context

The registers best-practice review (§1.4 A-all-1(4)) found that every amount
is a bare number with no currency field. The per-register PRs already added a
currency field for procurement (#3028), invoices and contract_boq (#3038),
contractors (#3029), warehouse (#3033), acquisition (#3036) and warranty
(#3038). Nine registers were still missing one.

## Decision

Add one `currency` field per remaining register, following the pattern the
per-register PRs use: type `list`, options `["LYD", "USD", "EUR"]`, placed in
the same section right after its amount, defaulting to `LYD` per the
financial_advances register rule (0076:71). No web or API change is needed:
the form already renders list fields, and the submit path already stores the
value.

| Register | Money field | Currency section / sort |
|---|---|---|
| financial_advances | requested / approved / disbursed / expense / returned amounts | Advance / 85 (one field governs all five amounts, which are all LYD by the register rule) |
| grid_power | connection_fee / deposit | Notice and works / 88 |
| optical_fiber | service_cost | Installation and test / 78 |
| quality | rework_cost | Result and closure / 116 |
| risks | contingency_cost | Response / 116 |
| change_control | cost_impact | Values / 63 |
| dismantle | dismantle_cost | Close / 77 |
| car_dispatcher | trip_cost | Booking / 289 |
| tools_equipment | purchase_price | Equipment / 37 |

The `INSERT`s use `ON CONFLICT DO NOTHING`, so there is no ordering hazard
with the PRs that add the money fields: the currency row is created even if
the amount lands later.

## The read projection

`reg_data_for` (0076) injected a fixed `'{"currency": "LYD"}'` for every
financial_advances record. Once the field exists that would mask a stored
currency on read, so the injection now keeps a stored value and defaults to
LYD when none is stored:

```sql
out := out || jsonb_build_object('currency', coalesce(p_data ->> 'currency', 'LYD'));
```

The patch is applied in place (same pattern as 0956): it reads the function
definition, replaces the one anchor line, and raises if the anchor is gone,
so a silent no-op is impossible. It touches no other line of the function,
and it composes with the warehouse patch in 4225, which touches a different
line (4223 < 4225, so 4223 applies first).

## Verification

- `pmis/apps/api/test/register-currency-fields.test.ts`: asserts the nine
  fields exist as LYD/USD/EUR lists defaulting to LYD, and that
  `reg_data_for` returns `USD` for an advance stored with USD and `LYD` for
  an advance with no stored currency.
- Manual: open a record of each kind, pick USD for the currency, save, reopen;
  the stored currency is shown, not LYD.
