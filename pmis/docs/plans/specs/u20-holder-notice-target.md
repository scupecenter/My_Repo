# U-20 callers, step 1: who gets the bell (migration 4817)

`holder_notice_target(kind, ref)`: the holder when available today, else the cover from `holder_of`; when nobody is available and no cover exists, the holder (the notice is never dropped). `redirected` says when the cover was used. Read only; no table, key, role or widening.

Why a helper first: reminders and escalations choose recipients in their own functions (`notif_escalation_tick`, `reminder_recipients_checked`, idle task alerts). Switching each is a behaviour change, so each switch is its own reviewed change that calls this one answer, with a test that the bell goes where the screen shows.

Remaining: switch those three writers; the inbox and bottleneck card show `holder_of` through `GET /holders/{kind}?refs=`; the approver stand-in prompt as a further cover source when its store exists.

## Step 3 (migration 4829): escalation reaches the cover
Design: escalate to both, the cover first and the manager line as now; store is the existing delegations row. notif_cover_escalation(now) is called first by notif_escalation_tick (patched in place); the manager and role steps are unchanged. The idle alert (alert_rules record_idle) is not changed: it has its own rule engine and recipients; own step.

## Step 4 (migration 4831): idle alert
alert_idle_cover(day) tells the cover of an unavailable ball-in-court holder about a record_idle hit (audience unchanged, delegations row as store, in region scope, deduped in alert_rule_fires); alert_rules_run is patched in place to call it first. Unverified here: the anchor in the latest alert_rules_run text (1083/1086/1368/1477 patched it before); CI is the check.
