import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor config for the Connect Mobile native apps (Android + iOS).
 * The web app in this directory is packaged as-is; `webDir` is the Vite
 * build output (`dist`). Run `npm run mobile:build` (build + `cap sync`)
 * to copy the web assets into the native projects.
 *
 * Bundle id `app.sham.connect` is the proposed id; confirm it when the apps
 * are registered in Google Play / App Store Connect. The two app files
 * (Android APK/AAB and iOS IPA) are produced by the build environment
 * (Android SDK / Xcode) and listed in the in-system App Marketplace.
 *
 * Capacitor is the one native wrapper for both platforms. The web assets are
 * bundled (no remote origin is loaded), links outside the app open in the
 * system browser (`openExternalLink` in `src/lib/mobile.ts`), and the
 * Android App Links filter plus `public/.well-known/assetlinks.json` carry
 * the https://<host>/connect deep link once the production origin and the
 * Play signing fingerprint replace their placeholders.
 */
const config: CapacitorConfig = {
  appId: 'app.sham.connect',
  appName: 'Connect Mobile',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
};

export default config;
