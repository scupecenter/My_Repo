import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor config for the Connect Mobile native apps (Android + iOS).
 * The web app in this directory is packaged as-is; `webDir` is the Vite
 * build output (`dist`). Run `npm run mobile:build` (build + `cap sync`)
 * to copy the web assets into the native projects.
 *
 * Bundle id `app.sham.connect` identifies both apps. The two app files
 * (Android APK/AAB and the iOS unsigned IPA) are produced by the build
 * environment (Android SDK / Xcode) and distributed only as downloadable
 * files from the in-system App Marketplace.
 *
 * Capacitor is the one native wrapper for both platforms. The web assets are
 * bundled (no remote origin is loaded), links outside the app open in the
 * system browser (`openExternalLink` in `src/lib/mobile.ts`), and the
 * Android App Links filter plus `public/.well-known/assetlinks.json` carry
 * the https://<host>/connect deep link once the production origin and the
 * Android release signing fingerprint replace their placeholders.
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
