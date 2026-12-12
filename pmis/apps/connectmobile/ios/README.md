# Connect Mobile - iOS (WKWebView shell)

The minimal WKWebView shell of Sham PMIS Connect for the App Store (item Connect Mobile, migration 9732). Bundle id
`app.sham.connect`. Publishing waits for the Apple developer account of the owner; this directory is the archive-ready
skeleton.

## What is here

- `Sources/ConnectMobile/AppDelegate.swift` and `WebViewController.swift`: a single full-surface web view on
  `/connect/chat` of the production origin; links outside the origin open in the system browser.
- `Sources/ConnectMobile/Info.plist` and `project.yml` (XcodeGen): the project is generated on a Mac with
  `xcodegen generate`, then archived in Xcode. No third-party dependency.
- The app icon is not committed: fill the asset catalog from `pmis/apps/web/public/icons/connect-1024.png`.

## Before the first archive

1. Replace `pmis.example.com` in `WebViewController.swift` with the production origin (the same value as the TWA host).
2. Set `DEVELOPMENT_TEAM` in `project.yml` when the Apple developer account exists.
3. App Store review note: the shell is a web wrapper, so the review asks for the demo account - the same sign-in
   credentials the owner gives for the web review of the marketplace listing.

The module switch `mobile.features > ios_wrapper` gates the feature on the product side (Settings > Connect > Mobile);
it does not change this build.
