# Connect Mobile marketplace card admin flow (settings only)

The admin now completes the whole Connect Mobile marketplace flow from the
settings screens, with no coding or SQL: host the APK at a stable https
address, record the release in Settings > Screens > Marketplace approvals
(card picker for the Android/iOS cards, version, SHA-256 fingerprint,
explicit download/App Store link, English and Arabic notes, scan result),
enable it there, then turn Connect Mobile (and Direct download for the
Android APK) on in Settings > Connect > Mobile, which now shows these
steps. Every signed-in user reads the enabled, scan-passed releases from
the new `GET /connect-mobile/app-releases` door (`mobile_app_releases()`)
and downloads/installs from the cards; settings admins preview them before
the switches are on. Off by default throughout.
