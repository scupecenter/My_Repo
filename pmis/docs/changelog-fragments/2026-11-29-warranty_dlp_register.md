## GR-4: Warranty / DLP Tracker (migration 1137)

### إضافة
- the Warranty and Defects Liability Period tracker: a counter per site and per as-built serial, starting at PAC (preliminary acceptance, Ahmed correction 13:14:23) and ended by FAC; the start point is a list in Settings; alert before expiry; claims linked to supplier or contractor and snags.

### Rollout
- Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Start basis is a Settings list (default PAC). Months by scope type and contractor are rows of the register itself (months field) and the next follow-up adds the Settings table of default months. Follow-ups named on this row: auto-create the site counter when PAC is approved; as-built serial rows created from the as-built register. No permission change: no grant seeded, Matrix row empty. No security settings touched.
