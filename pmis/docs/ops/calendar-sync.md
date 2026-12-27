# Calendar sync with Google and Outlook (FT-17, contracts 0.15.4252 and 0.15.9993, migrations 4252 and 9993)

Profile > Sync my calendar (each person). An administrator turns the sync on and enters the provider client in Settings > SLA and time > Calendar. The sync is OFF until then, and a provider with no client shows "Not set up by your administrator yet".

- Settings (0.15.9993): the switch, the check interval (5 to 1440 minutes), copy tasks out, show outside events, the days ahead (1 to 365) and the client id and secret of each provider. Every change has a reason and an audit row; the secret is encrypted by the API (authenticated data `app:<provider>`), is write only and is never returned. The client set here wins; the environment client below is the fallback. The redirect address to register with the provider is shown on the page (`CALENDAR_REDIRECT_URI`, else the public address of the workspace plus `/api/v1/me/calendar-sync/callback`). Nothing is synced while the export lock is on.
- Provider client (fallback): `GOOGLE_CALENDAR_CLIENT_ID` and `GOOGLE_CALENDAR_CLIENT_SECRET`, `OUTLOOK_CALENDAR_CLIENT_ID` and `OUTLOOK_CALENDAR_CLIENT_SECRET`, and `CALENDAR_REDIRECT_URI` (the API address `/me/calendar-sync/callback`, registered with the provider). Both or neither of a client's two values. 
- Connect: a person starts it in their profile. The browser goes to the provider's consent page and returns to the callback. The callback has no session. The state is 32 random bytes, stored only as a hash, good for 10 minutes and single use (taken on the first look, whatever the outcome); it only works with the HttpOnly cookie `sham_calstate` that the same browser got when it started (Lax, path `/api/v1/me/calendar-sync`). An unknown, used, expired or other-browser state all answer 401 alike. The callback is limited to 20 calls a minute per address (429). Tokens are stored encrypted and never returned.
- Sync: the person's own open tasks with a planned date go to one calendar per provider. The worker wakes every 5 minutes and syncs each enabled connection as its owner when its last run is older than the check interval of the setting (60 minutes by default); "Sync now" runs one connection. The workspace wins a conflict. The SLA due date is never written.
- Provider links: the Outlook delta link and every next link are followed with the Bearer token only on `https://graph.microsoft.com`; any other host fails the sync of that connection with an error and the token is never sent. A stored delta link on another host is ignored and the next run reads the calendar in full. Redirects from the provider are never followed.
- Database doors (migration 9993): the sync functions (`calendar_connection_tokens`, `calendar_sync_tasks`, `calendar_links_json`, `calendar_link_upsert`, `calendar_link_delete`, `calendar_connection_mark`) work only for the signed-in person and their own connection or tasks. The worker sets the owner as the actor before it touches a connection; only the list of enabled connections runs with no actor.
- Disconnect: the connection and its task links are removed. Copies already in the provider calendar are left alone.
- Errors: 409 `calendar_not_configured` when the server has no client for the provider; 401 `unauthorized` for a state that is not valid; 409 `invalid_transition` for a sync of a disabled connection.
- Tables: `calendar_oauth_states` (hashes of open connect flows, 10 minutes), `calendar_connections` (KEEP in the data reset, it is the person's own setup) and `calendar_task_links` (they go with their task).

- Events overlay: `GET /me/calendar-sync/events` reads the caller's own upcoming events live from the connected calendars for the My Work calendar. They are read only, shown to that person alone and never stored; our own copies are left out.
- Migration 9993: table `calendar_sync_apps` (KEEP in the data reset), owned by the definer role, row level security enabled and forced, no access for the app role; it is read and written only through definer functions.

- One system: per-person connections are governed by the Calendar catalog card in
  Settings > Integrations (`per_user_enabled` + OAuth client ids in config, client
  secrets in the sealed envelope). No environment client and no separate admin screen
  exist. Full delete from that card removes config, secret, links, connections/tokens,
  OAuth states and outbox rows; outbound work retries only through
  `automation_event_outbox`.
