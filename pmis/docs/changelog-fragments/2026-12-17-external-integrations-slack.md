# Channel chat integration (migration 99971, contract 0.15.99971)

Slack joins the external integrations as kind `slack`, off by default, activation only after a
System Admin enters the data in Settings: channel, workspace, notify_on (including
decision_recorded and decision_approved through the one notify framework), message format, API
base URL and OAuth client data, with the secret as an encrypted JSON envelope that is never
returned. OAuth connect with a signed expiring single-use state, a recorded connection test,
the channel list, threaded replies, signed inbound events and interactions with dedup, link
unfurl, a meeting-decision trigger that queues one decision row, and a scheduler that drains
the queue every minute (failures requeue until 3 attempts). Table `slack_messages` is
definer-only under forced RLS; data reset KEEP. Spec: `docs/plans/specs/slack-integration.md`.
