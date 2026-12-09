# Confirmations before delete or cancel

The app asks before something important is deleted or cancelled: a record of the daily plan, an export schedule, a snag photo, a dashboard template, the dashboard layout, an absence, a checklist row, a new-site draft, a pending email or phone change, the calendar feed, a passkey, an uploaded document, a label, and signing out while field actions wait on the device.

The dialog names the item and offers Cancel (focused) and the action. Nothing runs until the action is confirmed.

## Settings

Administration > Settings > Screens > Interface, the "Confirmations before delete or cancel" card:

- **Ask before deleting or cancelling important items** - the master switch (on by default). Off asks nothing beyond what the app asked before.
- One switch per area: Registers and records, Plans and schedules, Personal screens, Field app, List rows, Document files.
- **Countdown on high-risk confirmations** - how many seconds Confirm stays disabled on a high-risk confirmation (0 = no wait, up to 30).

Saving needs a System Admin or an all-regions delegate of admin.settings, a reason, and writes an audit row with before and after, like every guarded setting.

The destructive doors that already asked with a reason (users, groups, warehouse, the matrix, and the like) and the project data reset keep their own, stronger flows.
