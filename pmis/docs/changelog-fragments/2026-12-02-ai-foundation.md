## 2026-12-02 (added): AI integration foundation (migration 1661)
**Added**
- A new Settings > AI page: one model connection, off by default (no reading or writing) until the admin chooses the mode: off, read-only, or read and write (writing needs reading), for the System Admin only or their delegate, and every change is recorded.
- The provider is chosen from Settings: a local in-network server (any local server compatible with the provider interface) or an external provider, each provider with its address, model list, default model and timeout; on failure it can fail over once to the other provider, and no data leaves the network while the allow-external switch is off.
- Security: provider keys are stored encrypted and never shown, the model runs with the user own permissions and reads only, a daily limit per person and overall, an audit log for every use (with the provider and model actually used), and an instant kill switch that stops everything at once.
- Per-feature switches (text drafting, summaries, voice question, data-quality alerts, document reading) whose interfaces come in later releases and work only with the switch on and the mode not off.
- Who sees it: nobody until the System Admin turns it on and grants the use permission. Nothing public and nothing deleted.
