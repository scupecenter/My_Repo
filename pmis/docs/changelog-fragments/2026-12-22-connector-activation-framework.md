# Unified connector activation framework (points 11-16, migration 99979)

- One Zero-Code Activation Contract over the 9991 framework: connector
  templates (deployment cloud/embedded/self-hosted, required config and
  sealed secret fields, provider scopes, webhook events, expiry watch),
  Smoke Test Gate (activation only after every required check passes on the
  saved configuration), connector health screen (state, last successful
  sync/test, errors, subscriptions, event/audit trail), webhook subscription
  register with automatic registration/renewal, and credential/subscription
  expiry alerts through the central notifications unit.
- Slack, Zoom and Google Meet join the framework adoption (one vault, one
  health screen, one gate); secrets stay sealed in the Secret Vault and are
  never shown.
- Microsoft Teams: named scope proof (Calendars.ReadWrite,
  OnlineMeetings.ReadWrite.All, ChannelMessage.Send), Graph webhook
  subscriptions registered/renewed automatically with validation-token
  handshake and clientState verification; Tenant/Client/cloud settings.
- Zoom: webhook HMAC (existing), app_deauthorized wipes the token, switches
  the connector off and alerts; scope proof, expiry state and a copyable
  webhook URL in Settings; Account/Client/Webhook secrets sealed.
- Google Meet: OAuth connect from Settings (refresh token sealed in the
  vault), automatic refresh-token rotation, import/sync of Meet links and
  attendance, framework link and smoke gate.
- Connect: admin policies in Settings (max file size driving the enforced
  messaging limit, message retention with an audited sweep, link previews
  driving the existing door, push notifications with quiet hours).
- Hourly `connector_maintenance` job: subscription renewal watch, expiry
  alerts, Connect retention sweep. What needs company IT (keys, approvals,
  public HTTPS) is entered in Settings at install time; nothing else is
  needed to activate.
