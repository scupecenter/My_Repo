# Connect Mobile white-label identity from Settings (9985 completion)

Settings > Connect > Mobile gains a Branding section (off by default): app
display and short names in Arabic and English, primary/accent/background/
splash/icon-background colours and the status-bar style, beside the existing
distribution bundle id. Pressing Build carries the resolved identity in the
sealed build inventory; both mobile workflows stamp it into the native files
after `cap sync` (`apps/web/mobile/apply_branding.py`: Android launcher name
Arabic/English, theme/icon colours and applicationId; iOS display name
Arabic/English, launch background and bundle id), so the file registered in
the system's own App Marketplace carries the client's identity with no coding
and no external store — an iOS store-distribution profile is now refused at
build time with the enterprise/ad-hoc fix named. The in-app logo, font and
theme stay the client branding of Settings > Client Setup. The release cards
on the same screen already show the install link and QR code for each file.
