# Calendar sync with Google and Outlook (FT-17, contract 0.15.4252, migration 4252)

Profile > Sync my calendar (each person). The provider app is set in the server environment, so a provider with no client shows "Not set up by your administrator yet".

- Provider client: `GOOGLE_CALENDAR_CLIENT_ID` and `GOOGLE_CALENDAR_CLIENT_SECRET`, `OUTLOOK_CALENDAR_CLIENT_ID` and `OUTLOOK_CALENDAR_CLIENT_SECRET`, and `CALENDAR_REDIRECT_URI` (the API address `/me/calendar-sync/callback`, registered with the provider). Both or neither of a client's two values. The secret never enters the database or the screen.
- Connect: a person starts it in their profile. The browser goes to the provider's consent page and returns to the callback. The callback has no session; its signed state names the person. Tokens are stored encrypted and never returned.
- Sync: the person's own open tasks with a planned date go to one calendar per provider. The hourly worker syncs every enabled connection as its owner; "Sync now" runs one connection. The workspace wins a conflict. The SLA due date is never written.
- Disconnect: the connection and its task links are removed. Copies already in the provider calendar are left alone.
- Errors: 409 `calendar_not_configured` when the server has no client for the provider; 401 `unauthorized` for a state that is not valid; 409 `invalid_transition` for a sync of a disabled connection.
- Tables: `calendar_connections` (KEEP in the data reset, it is the person's own setup) and `calendar_task_links` (they go with their task).
