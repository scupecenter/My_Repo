## 2026-12-08 (doors): the web push result function needs the signed job context (no new table, no permission change)
**Security.** `push_mark`, the function the sender uses to record the result of each push, now refuses any session that does not carry the signed `web_push` job context. `PushService.sendDue` opens that context. Tighten only.
