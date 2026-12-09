# Calendar sync with Google and Outlook (N-087, contract 0.15.1620, migration 1620)

Settings > SLA and time > Calendar (admin) and Profile > Sync my calendar (each person). OFF by default.

- Switch and settings: setting `calendar.sync` {enabled false, poll_minutes 15, push true, pull true, pull_days 60}. Changed only by `admin_set_calendar_sync` (admin.settings, a reason, audit `calendar_sync_update`). The `disable_export` lock stops all syncing.
- Provider client: an admin enters the OAuth client id and secret of each provider (Google, Microsoft) in Settings. The secret is encrypted (AES-256-GCM, existing key, authenticated data `app:<provider>`), never returned, never logged, never in the audit row. Register the redirect address shown on the screen (`<APP_BASE_URL>/api/v1/me/calendar-sync/callback`) with the provider.
- Connect: a person starts it in their profile. The browser goes to the provider's own consent page and returns to the callback (a signed-in browser redirect, not a webhook; the signed `state` lasts 10 minutes and names the person). The refresh token is encrypted with the person and provider as authenticated data. Scopes: Google `calendar.app.created` and `calendar.events.readonly`; Microsoft `offline_access` and `Calendars.ReadWrite`.
- Disconnect: the token is wiped and the row stays (status `revoked`). Copies already in the provider calendar are left alone. A revoked grant at the provider sets `needs_reconnect`.
- Push (out): the person's own open tasks with a planned date (as in the personal feed) become all-day events in a calendar the app makes, "<product name> My Work". Site code and task name only. At most 100 changes per run.
- Pull (in): the person's own main-calendar events for the next `pull_days` days are stored for the person only and shown read only in the My Work calendar. They never create or change a task.
- Conflict policy: the workspace wins. When a task's date or title changes, its copy is overwritten. A task that is no longer open or dated is removed from the provider calendar. An edit made on the provider side to a copy of an unchanged task is not read back (the app calendar is not read) and stays until the task changes. Deleting the app calendar at the provider makes the next run make it again with every copy.
- Polling: one worker (`calendar_sync`, job run row) claims up to 5 due accounts a minute. No public webhook route.
- Tables (all KEEP in the data reset, RLS forced; the app role reads only own rows and never the token columns): `calendar_sync_apps`, `calendar_sync_accounts`, `calendar_sync_links`, `calendar_external_events`.
- Worker doors (`calendar_sync_claim`, `calendar_sync_work`, `calendar_sync_apply`) refuse any call outside the job context `calendar_sync`.
- Limits: all-day copies only; one calendar per provider per person; 500 tasks per person.
