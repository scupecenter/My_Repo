# Per-user field defaults (E11)

A person can mark one of their own record templates as their default for a register. A new record of that register then opens filled with it.

Where: the record form of every register (the side panel and the full page).
- "My default" (beside "Start from" on a new record): pick one of your templates, or "None" to stop.
- "Use for new records" (when you save a record as a template): sets the new template as your default at once.
- At most one default per person and register. Hiding a template also clears its default.

How it behaves: the default fills the form once when the new record opens. The form is not marked as changed, so closing it untouched does not ask to save. Values the default does not hold keep the register's own column defaults. It only fills the form: every right, field rule and value check of the normal create still applies, and the templates stay personal (nobody else sees them).

Settings: Settings > Screens > Interface > Field defaults (section `field_defaults` of `ui.features`, on by default). Off: new records do not open filled, and the "My default" and "Use for new records" controls are hidden. Templates themselves keep working.

Not covered, on purpose: forms that are not register records (site creation, task actions, issue quick create). They have fixed fields and their own approval flow, and they have no templates to take a default from.
