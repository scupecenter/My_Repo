import { Capacitor, registerPlugin } from '@capacitor/core';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Geolocation } from '@capacitor/geolocation';
import { Preferences } from '@capacitor/preferences';
import { PushNotifications } from '@capacitor/push-notifications';
import { registerConnectMobileDevice } from '../api/connectMobile';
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

/**
 * Push actions, deep links and the Android back button (Master decision 557,
 * items 104-117). Payloads carry IDs and type only, so a push tap is turned
 * into an internal route here - never into an external URL - and a deep link
 * is accepted only as an internal path. Heavy desktop routes are refused by
 * the shell guard after navigation, exactly like a typed address.
 */
interface MobilePushData {
  type?: string;
  id?: string;
  route?: string;
  [key: string]: unknown;
}

const PUSH_TYPE_ROUTES: Record<string, string> = {
  approval: '/approvals',
  approvals: '/approvals',
  approval_request: '/approvals',
  notification: '/inbox',
  inbox: '/inbox',
  message: '/connect/chat',
  chat: '/connect/chat',
  task: '/my-work',
  my_work: '/my-work',
  site: '/sites',
  field: '/field',
  snag: '/field',
  dashboard: '/dashboard',
  steering: '/steering-committee',
  portal: '/portal',
};

/** An internal app path from a push/deep-link value, or null when it is not one. */
function internalRouteOf(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const raw = value.trim();
  // A value with whitespace in it ('not a url') is not a route; URL parsing
  // would otherwise percent-encode it into a phantom internal path.
  if (/\s/.test(raw)) return null;
  // Custom scheme deep link: sham-connect://approvals or app.sham.connect://field
  const scheme = /^[a-z][a-z0-9+.-]*:\/\/(.+)$/i.exec(raw);
  if (scheme && !/^https?:\/\//i.test(raw)) {
    const rest = scheme[1]!.replace(/^\/+/, '');
    return internalRouteOf(`/${rest}`);
  }
  try {
    const url = new URL(raw, 'https://connect.invalid');
    if (!/^https?:$/.test(url.protocol)) return null;
    const path = url.pathname.replace(/\/{2,}/g, '/');
    if (!path.startsWith('/') || path.startsWith('//')) return null;
    return `${path}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

/** The route a push tap opens: an explicit internal route, else the type's screen, else the inbox. */
export function resolvePushRoute(data: MobilePushData | undefined | null): string {
  const explicit = internalRouteOf(data?.route);
  if (explicit) return explicit;
  const type = typeof data?.type === 'string' ? data.type.trim().toLowerCase() : '';
  return PUSH_TYPE_ROUTES[type] ?? '/inbox';
}

/** The route a deep link opens, or null when the link is not an internal app path. */
export function resolveDeepLink(url: string): string | null {
  return internalRouteOf(url);
}

type MobileBackAction = 'history' | 'start' | 'exit';

/** Android back: history first, then the role start route, then leave the app. */
export function resolveBackAction(input: {
  pathname: string;
  startRoute: string;
  canGoBack: boolean;
}): MobileBackAction {
  if (input.canGoBack) return 'history';
  if (input.pathname !== input.startRoute) return 'start';
  return 'exit';
}

interface MobileListenerHandlers {
  onNavigate: (route: string) => void;
  onPushReceived?: (data: MobilePushData) => void;
  /** Current location, read at press time so the handler never goes stale. */
  location: () => { pathname: string; startRoute: string; canGoBack: boolean };
  onResume?: () => void;
}

/**
 * Wire the native listeners: push received/action, appUrlOpen deep links,
 * the Android back button and resume. Returns a cleanup that removes every
 * listener. On the web this is a no-op, so the PWA flow is unchanged.
 */
export async function installMobileListeners(
  handlers: MobileListenerHandlers,
): Promise<{ supported: boolean; remove: () => Promise<void> }> {
  if (!isNative()) return { supported: false, remove: async () => undefined };
  const { App } = await import('@capacitor/app');
  const handles: Array<{ remove: () => Promise<void> }> = [];
  handles.push(
    await PushNotifications.addListener('pushNotificationReceived', (n) => {
      handlers.onPushReceived?.((n.data ?? {}) as MobilePushData);
    }),
  );
  handles.push(
    await PushNotifications.addListener('pushNotificationActionPerformed', (a) => {
      handlers.onNavigate(resolvePushRoute((a.notification.data ?? {}) as MobilePushData));
    }),
  );
  handles.push(
    await App.addListener('appUrlOpen', ({ url }) => {
      const route = resolveDeepLink(url);
      if (route) handlers.onNavigate(route);
    }),
  );
  handles.push(
    await App.addListener('backButton', () => {
      const loc = handlers.location();
      const action = resolveBackAction(loc);
      if (action === 'history') window.history.back();
      else if (action === 'start') handlers.onNavigate(loc.startRoute);
      else void App.exitApp();
    }),
  );
  if (handlers.onResume) {
    handles.push(
      await App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) handlers.onResume?.();
      }),
    );
  }
  return {
    supported: true,
    remove: async () => {
      await Promise.all(handles.map((h) => h.remove().catch(() => undefined)));
    },
  };
}

interface ConnectFilesPlugin {
  save(opts: { name: string; base64: string; mime: string; share?: boolean }): Promise<{ uri: string; saved: boolean }>;
}
const ConnectFiles = registerPlugin<ConnectFilesPlugin>('ConnectFiles');

/**
 * Save a downloaded chat attachment natively: on Android/iOS the bytes go
 * through the ConnectFiles bridge (Downloads/MediaStore + share sheet on
 * Android, Documents + share sheet on iOS); on web an anchor download.
 */
export async function saveNativeFile(name: string, blob: Blob): Promise<{ saved: boolean; uri?: string }> {
  if (!isNative()) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return { saved: true };
  }
  const buf = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < buf.length; i += 0x8000) binary += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  const res = await ConnectFiles.save({ name, base64: btoa(binary), mime: blob.type || 'application/octet-stream', share: true });
  return { saved: res.saved, uri: res.uri };
}
