## 2026-12-11: team chat integration (Teams) — 0.15.9619

### Addition
- A new "Team chat" (Teams) integration in Settings ← Security ← Integrations, off by default; the System Admin enables it after entering the settings.
- Full settings: channel, team name, notification events, message format (card or plain text), and the secret (webhook address and security token) stored encrypted and never shown.
- Sending notifications to the team channel (message card), and receiving channel events via a signed webhook, with a message log and de-duplication.
- No credentials or addresses written in code; everything is settings the admin enters.
