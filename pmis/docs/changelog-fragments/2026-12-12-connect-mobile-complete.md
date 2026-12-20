# Connect Mobile: the complete core and the add-on marketplace

The Connect Mobile app is complete in one pull request: the full settings contract
(voice and video calling and meetings, employee services covering tasks, approvals, notifications,
calendar, documents and search, external channels off by default, approvals online
only, push notifications carrying identifiers only, and an emergency kill switch that preserves
data and pending work), the sync contract built on the field-queue rules, and registration
in the add-on marketplace with two cards: Android APK/AAB and the unsigned iOS IPA,
distributed as two downloadable files from the system's add-on marketplace only
(the installation file, the icons and the Android and iOS shells) behind the `mobile.features` switch,
which is off by default (migration 9732, contract 0.15.9732).

The mobile server side is also complete: a device-token registry, an APNs/FCM sender on the central
notifications unit with identifier-only payloads that respect quiet hours,
provider keys entered by the admin sealed with AES-256-GCM and never displayed
(off by default at every switch), an offline-work sync ledger with idempotency keys
and online-only approvals, and an offline store encrypted with
AES-256-GCM using a device key in the platform keystore, with no plaintext at all.
