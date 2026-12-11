import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor config for the Sham PMIS native apps (Android + iOS).
 * The web app in this directory is packaged as-is; `webDir` is the Vite
 * build output (`dist`). Run `npm run mobile:build` (build + `cap sync`)
 * to copy the web assets into the native projects.
 *
 * Bundle id `com.sham.pmis` is the proposed id; confirm it when the apps
 * are registered in Google Play / App Store Connect. The two app files
 * (Android APK/AAB and iOS IPA) are produced by the build environment
 * (Android SDK / Xcode) and listed in the in-system App Marketplace.
 */
const config: CapacitorConfig = {
  appId: 'com.sham.pmis',
  appName: 'Sham PMIS',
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
