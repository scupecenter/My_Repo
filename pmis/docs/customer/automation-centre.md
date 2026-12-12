# Automation centre

Settings > Alerts > Automation (System Admin only). It shows what the system does for you when something happens: "When ... then notify ...".

- Every automation is an alert rule. When it fires it sends an in-app notification, and the rule can also email its audience and send a webhook (see Actions below). Nothing is changed in any record, state or permission.
- Each card shows the condition in words, who is notified, whether it is on, and when it last ran and for how many targets.
- Templates are ready-made rules (weekly status missing, an issue idle for 7 days, and the kinds you already have). "Use this template" asks for a reason and creates a normal alert rule that is switched on. Change it later in Manage rules.
- The system runs the rules every day. Each run is listed under Recent runs with "System" as the one who ran it. A run that notified someone is also in the Audit Log as `alert_rule_run`, with no user.
- Who may manage the rules did not change: System Admin.

## Closed record with an open linked record

The rule kind "Closed record with an open linked record" checks the register links declared in Settings. Once a week, for each link that has at least the minimum number of approved records whose linked record (in the other register) is still open, neither approved nor voided, the audience of the rule gets one notification with the count. Leave the register and field empty to check every link. It only sends a notification; no record is changed.

## Preview and log of a rule

Each rule card has two buttons. "Preview now" shows what the rule would send today (how many items and how many notifications, with the targets) and sends nothing; it also works for a rule that is switched off. "Log" shows the last times the rule fired. Both are for System Admins and only read.

## Actions: email and webhook

In the rule form, "Actions when the rule fires" has two switches. Both are off by default, so an existing rule behaves as before.

- Email the audience: each person who gets the notification also gets a mail in their own language, through the normal mail queue (valid address, hourly cap per person, listed in the Mail log). If the notification type "alert_rule" is already mailed in Settings, no second mail is sent.
- Webhook: one delivery for each active outbound destination (Settings > Integrations > Outbound) that lists the event "Automation rule fired". The destination keeps its own secret, retries and dead list, and nothing is sent while outbound sending is off or the export lock is on. Chat destinations do not offer this event.

Actions run once for each rule, period and target (the same journal that prevents a repeat notification), and the journal records which actions ran. Assign, transition (entry/review only, never approve/void), create (one entry draft) and fill (one non-derived field) act on the target record. Every action type is off by default in the action settings (master + per type); an admin enables them with a reason, and each executed action is audited. Default templates exist for every alert kind and start disabled. The data reset plan is unchanged: the actions are part of the rule (configuration) and the journal is already a log table.
