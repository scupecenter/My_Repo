# Automation rule actions — completion (8105)

One canonical engine. Existing notify/set_field/propose_version plus assign, transition (submit only), create_record and webhook (queued only, https allow-list, delivery off by default). Per-rule enable and dry-run already exist; idempotency and the failure queue are `automation_action_queue` (RLS forced, revoked from PUBLIC/app). Settings key `automation.actions`, off by default.

## العربية
محرك واحد لقواعد الأتمتة: تعيين، انتقال (إرسال فقط)، إنشاء سجل، وخطاف ويب في قائمة انتظار فقط. الإعدادات في `automation.actions` وموقوفة افتراضياً.
