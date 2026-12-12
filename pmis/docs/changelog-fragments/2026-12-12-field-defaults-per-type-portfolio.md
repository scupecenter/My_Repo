# Field defaults per record type and portfolio inheritance (C5-3)

Contract 0.15.10501, migration 10501 (depends on migration 10031).

- A default template now has a scope: one record type of the register, or the
  whole register. One active default per person, register and scope; every switch
  is audited with its scope.
- A form filled by a default offers "clear the fill": it removes only the filled
  values, the default stays set, and a toast can restore the fill. The same web
  UI serves phones.
- Hiding a default template suggests an alternative for the same scope (same
  record type first, then most used, then newest) with a one-click "set as
  default", or says plainly that there is none.
- Portfolio-level defaults are inherited by projects. Inheritance order, most
  specific first: explicit template, my default for this record type, my
  register-wide default, the project default, the portfolio default, empty. The
  form shows "inherited from portfolio", an override indicator, and "restore the
  inherited default".
- Settings > Screens > Interface gains the complete `field_defaults` toggles:
  `per_record_type`, `clear_fill_button`, `suggest_alternative`,
  `portfolio_inheritance` and `audit_applied`, each present even while inactive
  and off by default.
