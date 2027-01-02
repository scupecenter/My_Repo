# Automation centre

Settings > Alerts > Automation (System Admin only). It shows what the system does for you when something happens: "When ... then notify ...".

- Every automation is an alert rule. The only action is a notification. Nothing is changed in any record, state or permission.
- Each card shows the condition in words, who is notified, whether it is on, and when it last ran and for how many targets.
- Templates are ready-made rules (weekly status missing, an issue idle for 7 days, and the kinds you already have). "Use this template" asks for a reason and creates a normal alert rule that is switched on. Change it later in Manage rules.
- The system runs the rules every day. Each run is listed under Recent runs with "System" as the one who ran it. A run that notified someone is also in the Audit Log as `alert_rule_run`, with no user.
- Who may manage the rules did not change: System Admin.

## Closed record with an open linked record

The rule kind "Closed record with an open linked record" checks the register links declared in Settings. Once a week, for each link that has at least the minimum number of approved records whose linked record (in the other register) is still open, neither approved nor voided, the audience of the rule gets one notification with the count. Leave the register and field empty to check every link. It only sends a notification; no record is changed.

## Preview and log of a rule

Each rule card has two buttons. "Preview now" shows what the rule would send today (how many items and how many notifications, with the targets) and sends nothing; it also works for a rule that is switched off. "Log" shows the last times the rule fired. Both are for System Admins and only read.

## Late task reminder

The rule kind "Late task reminder" reminds people about tasks that are past their planned date while they still wait for their entry (open, entry or returned). Approvals already had reminders; this covers the entry step, which had none.

- It fires for every such task once the days late you set (default 1) have passed, and again every "repeat" days (default 7) until the task moves on (submitted, approved, N/A).
- It notifies the rule audience (System Admins or a module) and, when "Also remind the person who holds the task" is on (default), the person the task is with, or else the people who may enter it in the Matrix cell of the task. Each person gets one notice per step.
- The task is never changed. The rule can be previewed with "Preview now", locked, and run on the daily job like every rule. Use the template "Late task reminder" to start.

## Starter rules, entry holders and cross-register rules

Four ready-made automation rules are seeded switched OFF: a late approval reminder to the ball holder, an idle draft reminder to the people who enter, a notice when a record is returned, and the missing weekly status. Review one and switch it on when you want it; nothing runs until you do.

- The audience "the people who enter" reaches the entry holders of the record's register and region.
- A rule may leave the register empty to watch all registers (state, idle, record event and new-version rules). A date rule still names its register, and a rule for all registers takes no extra conditions.
- Switching a rule on arms it from that moment: state and new-version rules only react to changes after they were switched on, so old records never flood people. Previewing a switched-off rule shows what would happen if you switched it on now, and sends nothing.
- Every record has an Automations tab: the enabled rules watching its register and the rules that already fired for it.

## Default rules and the weekly data-completeness reminder

The daily run puts the default rules in place once: one idle rule for each enabled main register (a record in its entry state for 14 days) and the weekly data-completeness rule. Every week, each region with at least the minimum number of active sites with missing data (no delivery scenario, or a task with no actual date while a later task of the site already has one) notifies the sites module audience of that region; the notification opens the sites with data gaps. Defaults are ordinary rules: a System Admin can edit them or switch them off in Settings, and the change is kept.
