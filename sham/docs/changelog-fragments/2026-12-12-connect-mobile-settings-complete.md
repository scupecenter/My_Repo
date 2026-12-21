# Connect Mobile: full settings contract on one screen, one Capacitor wrapper

- Settings > Connect > Mobile now edits the full Connect Mobile contract
  (communication, employee services, auth/device, offline, capture, location,
  Arabic/English/RTL, kill switch, push, bearer-token scope, distribution and
  the Marketplace release cards), stored under `mobile.features.settings`
  with the same reason + step-up + If-Match + audit discipline. External
  channels, location tracking and the bearer-token write scope stay off by
  default; locked invariants cannot be weakened from the screen or the API.
- Capacitor is the one native wrapper (Android APK/AAB, iOS IPA, bundle id
  `app.sham.connect`); the settings keys are `android_capacitor` /
  `ios_capacitor`. Carry proof: `apps/web/mobile/README.md`.
