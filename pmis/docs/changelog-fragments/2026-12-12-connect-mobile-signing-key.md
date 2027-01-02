# Connect Mobile Android signing key entered once (9732)

Settings > Connect > Mobile gains the Android signing-key panel: an admin
generates the release keystore in the system or imports an existing PKCS#12
keystore once (off by default, reason + step-up, audited). The keystore is
stored sealed on the server; only alias, SHA-256 fingerprint, serial, source
and persisted state are recorded in settings. The same persisted key signs
every build distributed through the system's own App Marketplace; replacing
it requires explicit confirmation because a change breaks updates. The
Android build workflow verifies the signing certificate fingerprint on
every signed build.
