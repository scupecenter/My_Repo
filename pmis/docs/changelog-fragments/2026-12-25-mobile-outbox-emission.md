# Mobile companion Outbox emission (item 115)

- The companion events now actually emit from the connect-mobile
  doors through the one existing automation Outbox intake
  (`automation_emit_event` into `automation_event_outbox`): interface
  routing and kill-switch lock from the interface read, offline
  applied/conflict and approval decided from answered sync actions,
  and push alerted from the push sender and the admin test send.
- IDs-only subjects (the dotted event name plus `*_id` values), the
  existing dedupe keys (`event:record:idempotency`, hashed only when
  they would exceed the intake bound), and no mobile-specific cron,
  queue or dedupe store: retry, backoff and DLQ stay with the Outbox.
- Nothing queues until activation: the module switches and the
  automation.orchestration master/event_intake/outbox switches are
  all off by default, and an intake refusal never fails a mobile door.
- Acceptance: unit proof of codes/dedupe/IDs-only mapping plus a
  server test that activates the switches, calls the doors twice,
  and reads back exactly one Outbox row per dedupe key.
