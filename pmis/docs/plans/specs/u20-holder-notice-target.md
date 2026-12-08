# U-20 callers, step 1: who gets the bell (migration 4817)

`holder_notice_target(kind, ref)`: the holder when available today, else the cover from `holder_of`; when nobody is available and no cover exists, the holder (the notice is never dropped). `redirected` says when the cover was used. Read only; no table, key, role or widening.

Why a helper first: reminders and escalations choose recipients in their own functions (`notif_escalation_tick`, `reminder_recipients_checked`, idle task alerts). Switching each is a behaviour change, so each switch is its own reviewed change that calls this one answer, with a test that the bell goes where the screen shows.

Remaining: switch those three writers; the inbox and bottleneck card show `holder_of` through `GET /holders/{kind}?refs=`; the approver stand-in prompt as a further cover source when its store exists.
