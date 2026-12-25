# Mobile Role-Aware negative tests (items 105, 114)

- Higher-role data inside a lower role interface is now refused by the
  server settings contract, never stored: the Executive Pulse belongs to
  the executive interface only, and reviewer/executive can never be given
  an offline queue. The client resolvers force the same locks and the
  settings screen shows the lower-interface pulse switches locked off.
- Negative tests: an employee holding a narrower role is never widened
  by a higher one, unknown role codes resolve to no interface, fresh
  step-up never substitutes for the executive role, and a client
  claiming a higher role in the query or headers changes nothing - the
  server resolves the interface from the authenticated session's
  assignments alone.
