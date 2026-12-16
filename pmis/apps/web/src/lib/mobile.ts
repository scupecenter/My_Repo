import { Capacitor } from '@capacitor/core';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Geolocation } from '@capacitor/geolocation';
import { Preferences } from '@capacitor/preferences';
import { PushNotifications } from '@capacitor/push-notifications';
import { registerConnectMobileDevice } from '../api/connectMobile';
import { captureNativePhoto, type NativePhotoResult } from './nativeCamera';
import { MOBILE_PERF, measureMobileRequest, mobileRequests } from './mobilePerf';

/**
 * Native-capability wrapper for the Connect Mobile mobile apps (Capacitor).
 * Web fallback: every capability that needs the native shell reports
 * `supported: false` on the web, so the existing web/PWA flow keeps
 * working unchanged. Nothing in this module changes web behaviour.
 *
 * Built on the shell/offline/push contracts in
 * `apps/connectmobile/src/shell.ts`, `offline.ts` and `push.ts` describe
 * the same capabilities at the settings level; this module is the
 * Capacitor implementation of them for the native apps.
 */

export type MobilePlatform = 'web' | 'ios' | 'android';

export const isNative = (): boolean => Capacitor.isNativePlatform();

export const getPlatform = (): MobilePlatform =>
  Capacitor.getPlatform() as MobilePlatform;

type NotSupported = { supported: false; reason: string };
const notSupported = (reason: string): NotSupported => ({ supported: false, reason });

export type PhotoResult =
  | { supported: true; dataUrl: string }
  | NotSupported;

/**
 * Take a photo with the in-app camera (native only). This is the camera
 * the `qc.require_in_app_camera` switch (MB-04) requires: a photo taken
 * with the in-app camera, not picked from the gallery. On the web the
 * existing file-upload flow handles photos instead.
 */
export async function takePhoto(): Promise<PhotoResult> {
  if (!isNative()) return notSupported('web');
  const photo = await Camera.getPhoto({
    // Smaller upload on a mobile link: long edge capped, evidence quality kept.
    quality: MOBILE_PERF.photoQuality,
    width: MOBILE_PERF.photoMaxEdgePx,
    allowEditing: false,
    resultType: CameraResultType.DataUrl,
    source: CameraSource.Camera,
  });
  if (!photo.dataUrl) return notSupported('no-data');
  return { supported: true, dataUrl: photo.dataUrl };
}

export type { NativePhotoResult };

/**
 * Take a photo with the in-app camera and return it as an uploadable File
 * (file protection item 8): permission is checked and requested first, the
 * source is forced to the device camera (never the gallery), and the result
 * feeds the same upload path as a picked file. This is the capture the Field,
 * DocSlots and SiteSnags surfaces use on native; only its result may be
 * marked `in_app_camera: true` for `qc.require_in_app_camera`.
 */
export function takePhotoFile(): Promise<NativePhotoResult> {
  return captureNativePhoto({
    isNative,
    checkPermissions: () => Camera.checkPermissions(),
    requestPermissions: () => Camera.requestPermissions({ permissions: ['camera'] }),
    getPhoto: () => Camera.getPhoto({
      quality: MOBILE_PERF.photoQuality,
      width: MOBILE_PERF.photoMaxEdgePx,
      allowEditing: false,
      resultType: CameraResultType.DataUrl,
      source: CameraSource.Camera,
    }),
  });
}

export type LocationResult =
  | { supported: true; latitude: number; longitude: number; accuracy: number }
  | NotSupported;

/**
 * Current device location (native and web). Used for the photo geofence
 * (MB-03). On the web it uses the browser geolocation when available;
 * when the browser has no geolocation it reports not supported.
 */
export async function getLocation(): Promise<LocationResult> {
  if (isNative()) {
    const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 10000 });
    return {
      supported: true,
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracy: pos.coords.accuracy,
    };
  }
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return notSupported('no-geolocation');
  }
  return new Promise<LocationResult>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          supported: true,
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        }),
      () => resolve(notSupported('denied')),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  });
}

/**
 * Offline key/value storage. On native this is the Capacitor Preferences
 * store; on the web it falls back to localStorage (the same store the
 * Preferences web implementation uses), so values survive a reload.
 */
export async function storeValue(key: string, value: string): Promise<void> {
  try {
    await Preferences.set({ key, value });
  } catch {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  }
}

export async function readValue(key: string): Promise<string | null> {
  try {
    const { value } = await Preferences.get({ key });
    if (value !== null) return value;
  } catch {
    // fall through to localStorage
  }
  if (typeof localStorage !== 'undefined') return localStorage.getItem(key);
  return null;
}

const DEVICE_ID_KEY = 'connect-mobile.device-id';

/** This install's stable device id for the server registry; made once and kept in Preferences.
 * Concurrent callers share one in-flight read/write, so two ids can never race into storage. */
export function deviceId(): Promise<string> {
  return mobileRequests.run('connect-mobile.device-id', () => deviceIdOnce());
}

async function deviceIdOnce(): Promise<string> {
  const existing = await readValue(DEVICE_ID_KEY);
  if (existing) return existing;
  const webCrypto: Crypto | undefined = globalThis.crypto;
  const id = webCrypto && typeof webCrypto.randomUUID === 'function'
    ? webCrypto.randomUUID()
    : webCrypto && typeof webCrypto.getRandomValues === 'function'
      ? `device-${[...webCrypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('')}`
      : `device-${Date.now().toString(36)}`;
  await storeValue(DEVICE_ID_KEY, id);
  return id;
}

/**
 * Push-notification registration (native only). Asks permission, registers with APNs/FCM and sends the token to
 * the server device registry (POST /connect-mobile/push/register), so the sender can wake this device. On the
 * web the existing Web Push flow (VAPID) is used instead; see `src/api/push.ts`. A server refusal (module off,
 * kill switch, device limit) is reported, never hidden.
 */
export type PushResult = { supported: true } | NotSupported;
/** Concurrent registration triggers (sign-in + resume + settings) share one registration. */
export function registerPush(appVersion?: string): Promise<PushResult> {
  return mobileRequests.run('connect-mobile.register-push', () => measureMobileRequest(() => registerPushOnce(appVersion)));
}

async function registerPushOnce(appVersion?: string): Promise<PushResult> {
  if (!isNative()) return notSupported('web');
  const perm = await PushNotifications.requestPermissions();
  if (perm.receive !== 'granted') return notSupported('denied');
  const platform = getPlatform();
  if (platform !== 'ios' && platform !== 'android') return notSupported('web');
  const id = await deviceId();
  const registered = new Promise<PushResult>((resolve) => {
    void PushNotifications.addListener('registration', (token) => {
      registerConnectMobileDevice({
        device_id: id,
        platform,
        push_token: token.value,
        ...(appVersion ? { app_version: appVersion } : {}),
        locale: typeof navigator !== 'undefined' ? navigator.language : undefined,
      }).then(
        () => resolve({ supported: true }),
        () => resolve(notSupported('server-refused')),
      );
    });
    void PushNotifications.addListener('registrationError', () => resolve(notSupported('registration-error')));
  });
  await PushNotifications.register();
  return registered;
}

/**
 * Open a link outside the app in the system browser, so a sign-in or a
 * document never leaves the system browser trust boundary. Same-origin app
 * routes stay inside the app and are the router's business, not this helper's.
 */
export function openExternalLink(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (typeof window === 'undefined') return false;
  window.open(parsed.href, '_blank', 'noopener,noreferrer');
  return true;
}
