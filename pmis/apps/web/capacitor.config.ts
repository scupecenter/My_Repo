import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor config for the Connect Mobile native apps (Android + iOS).
 * The web app in this directory is packaged as-is; `webDir` is the Vite
 * build output (`dist`). Run `npm run mobile:build` (build + `cap sync`)
 * to copy the web assets into the native projects.
 *
 * Bundle id `app.workspace.connect` identifies both apps. The two app files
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
// White-label identity from Settings > Connect > Mobile (branding section +
// distribution.bundleId), exported by mobile/build_exchange.py for a Build
// dispatch; unset (local/test builds) keeps the built-in identity. The
// native name/colours are stamped after cap sync by mobile/apply_branding.py.
const config: CapacitorConfig = {
  appId: process.env.CONNECT_BUNDLE_ID || 'app.workspace.connect',
  appName: process.env.CONNECT_APP_NAME_EN || 'Connect Mobile',
  backgroundColor: process.env.CONNECT_BRANDING_BACKGROUND_COLOR || undefined,
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    // Capacitor 8 removed android.adjustMarginsForEdgeToEdge in favour of the
    // System Bars core plugin; Capacitor 9 defaults insetsHandling to
    // 'native', which stops injecting the --safe-area-inset-* CSS variables.
    // Keep 'css' so the existing safe-area layout keeps working unchanged.
    SystemBars: {
      insetsHandling: 'css',
    },
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'banner', 'list'],
    },
    // Encrypted SQLite (SQLCipher) for the native offline briefcase/queue.
    // The passphrase is app-wide build configuration, not a user secret: every
    // record inside is additionally sealed AES-256-GCM under the per-user
    // non-extractable device key (src/lib/mobileSqliteStore.ts), so the file
    // is ciphertext twice over and no plaintext fallback exists.
    CapgoCapacitorDataStorageSqlite: {
      encryptionSecret: 'sham-connect-mobile-sqlcipher-v1',
    },
  },
};

export default config;
