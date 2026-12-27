# Push packages 8/23/60 repair (#3894)

- Removed every environment fallback for VAPID, FCM/APNs and Expo/OneSignal secrets; sealed Settings rows only, OFF by default, Test Connection fingerprint gate (now covering field mapping and conflict policy) before enabling.
- Central channel catalog now lists web_push, mobile_push, expo and onesignal; full Arabic/English provider screens with save/test/sync/complete-delete.
- Expo receipts are stored, synced in pages through pinned HTTPS to fixed official hosts, and applied locally (gone tokens pruned); incoming subscriptions are cursor-paginated with masked tokens.
- Dedupe per token, retry/dead-letter classification, secret-free outcome logs, RBAC admin doors, FORCE RLS, one push_subscriptions register and the existing outbox path only.
