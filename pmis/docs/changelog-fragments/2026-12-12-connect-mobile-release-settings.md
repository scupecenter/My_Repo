Connect Mobile release readiness: Android signing (signing-key
 generation/import, persisted sealed), version/update and marketplace
 card-state settings (off by default, metadata only — secret material
 stays sealed as CI secrets), with the Android workflow building the
 signed APK/AAB when those secrets exist and the test package until then,
 and the iOS workflow building the unsigned IPA file. Both files are
 distributed only as downloadable files from the system's own App
 Marketplace.
