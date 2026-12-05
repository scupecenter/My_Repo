# Print or save as PDF of a list, a view or a record (E15)

Where: the More menu of every register list and of Site Master has "Print / Save as PDF". A record opened in the side panel or on its own page has a printer button at the top right ("Print this record").

Where it applies: the More menu of every register list, Site Master, the task grid (Tasks of a site) and Daily Plan; the printer button on a register record (side panel and full page) and on a task (side panel).

Where it deliberately does not: the dashboard (it has its own landscape print rules), report pages (they use the `PrintSheet` layout and its own button), Settings pages and audit logs (admin screens, not work lists; the export lock and audit rules stay as they are), and pickers and dialogs.

What it does: it opens the browser print dialog. Choose "Save as PDF" there to get a file. Nothing is stored on the server or sent anywhere.
- A list or view prints the page as filtered on screen. The side bar, top bar and toolbars are hidden. The top of the page shows the product name, the title, the filters used and, if on, who printed it and when. The foot shows the product name, the title and the foot note.
- A record prints alone: its panel is copied into a print-only sheet with the same head and foot, including the values typed in its fields.

Settings: Settings > Screens > Interface > Print and PDF (the setting `ui.features`, section `print`).
- Paper for lists and views: A4 landscape (default) or portrait.
- Paper for a single record: A4 portrait (default) or landscape.
- Show who printed it and when: on by default.
- Foot note in English and in Arabic: up to 200 characters each, empty by default.

Export lock: when the admin "disable export" lock is on, the menu item and the record button are disabled and show the reason, like every other file built on screen.

Not affected: rights, record data, files and exports. The migration (0925) only adds the section to the stored setting's default and its validation; a stored value without the section takes the defaults.

Rollout to Warehouse and Approvals: the Warehouse page has a More menu with "Print / Save as PDF" that prints the open tab (items, movements, stock, reorder, returns, dispatch, gaps) titled with the tab name; Approvals has the same item and prints the filtered list with the search text as the filter line. Both use the same Print settings and the same export lock.

## Rollout to the data-list pages (R3-15)
Print / Save as PDF (More menu) is now also on: Workload, Reconciliation, Templates, Forms library, Audit log, Activity report, Job runs and Deployments, Mail delivery, Online sessions (through `PageHeader print`); and on Announcements, Announcement results, As-built items, Manual items, Contractors reports, Security log, Register batch, Users, Departments, Roles, Delegation, Assignments, Permission profiles, Online now, Reorder limits, Supplier returns, Company onboarding, Responsibility matrix and Template mapping (through `PrintViewButton`). The export lock, orientation, printed-by line and foot note from Settings > Screens > Interface > Print apply to all of them.
Not included: Settings pages and dashboards (no list or record to print), the contractor performance and score ranking cards (read-only cards under Contractors reports, printed with that page), and record pages already covered by `PrintRecord`.
