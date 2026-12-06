# Alerts to Slack or Teams (Settings > Alerts > Outbound)

Who: the system administrator (`admin.settings`).

1. Create an incoming webhook for the channel in Slack or Microsoft Teams and copy its URL.
2. Settings > Alerts > Outbound > Add > Type: Slack or Teams. Paste the URL, choose Approval due and/or SLA escalation, give a reason, save.
3. Turn the Outbound switch on if it is off. It is off by default and stays blocked while the export lock is on.

What is sent: one line, "<product name>: <notice kind> - <title>" (the title at most 300 characters, line breaks removed). No link, no id, no record content.
What is kept: the URL is stored encrypted and cannot be read back. The list shows only the host. To change it, paste a new URL; leaving the saved value keeps it.
Accepted hosts: hooks.slack.com, *.webhook.office.com, *.logic.azure.com, *.environment.api.powerplatform.com.
Not built: SMS and calendar sync.
Failures show in the delivery log (queued, sent, failed) like every other destination.
Each destination shows its format in the list: Slack, Microsoft Teams, or a signed webhook. It follows the URL host and cannot change after the destination is created.
