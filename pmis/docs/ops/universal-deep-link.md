# Universal deep link (L-A4)

One address shape for any record: `/go/<kind>/<ids>`. It redirects to the screen that already opens the record, and that screen applies the person's rights as always (a person without access sees what they see today when they open that screen). Nothing is stored and no API is added.

| Address | Opens |
| --- | --- |
| `/go/site/:id` | `/sites/:id` |
| `/go/company/:id` | `/companies/:id` |
| `/go/register/:key/:id` | `/registers/:key?record=:id` |
| `/go/task/:siteId/:id`, `/go/snag/:siteId/:id`, `/go/document/:siteId/:id` | the site page with that task, snag or document open |
| `/go/movement/:id` | `/warehouse?movement=:id` |

An unknown kind, a wrong number of ids or an id with odd characters shows a plain "this link does not point to a record" message. The builder `deepLinkPath()` in `lib/deepLink.ts` is the one place that writes these addresses, for copy-link buttons. No Settings switch: it only adds an address.

## Copy-link actions now use it (L-A4 extension)
- The task drawer and the register drawer "Copy link" buttons copy `/go/task/<site>/<task>` and `/go/register/<key>/<record>`.
- The row menu "Copy link" turns the row's path into the same address when it is a site, company, task, snag, document, register record or warehouse movement (`toDeepLink`); any other path is copied as it is.
- `/go/meeting` and `/go/meeting/<id>` open the Meetings register (meetings are a register).
- The old addresses keep working; nothing is removed. Rights are applied by the target screen as before.
