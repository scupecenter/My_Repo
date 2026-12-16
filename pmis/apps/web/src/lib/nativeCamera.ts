/**
 * The native in-app camera flow (file protection item 8, 2026-12-16), kept
 * free of Capacitor imports so the whole flow — permission check, permission
 * request, capture, File building — is unit-tested with fakes. `lib/mobile.ts`
 * wires the real Capacitor Camera plugin into these deps; the upload surfaces
 * (Field, DocSlots, SiteSnags) call `takePhotoFile()` from there.
 *
 * A photo from this flow is the only one a surface may mark
 * `in_app_camera: true`: the source is forced to the device camera, never the
 * gallery, and the permission state is checked before capture. A web
 * `<input capture>` photo is not marked, so `qc.require_in_app_camera` means
 * the native app, honestly.
 */
export interface CameraPermissionState {
  camera: string;
  photos?: string;
}

export interface NativeCameraDeps {
  isNative: () => boolean;
  checkPermissions: () => Promise<CameraPermissionState>;
  requestPermissions: () => Promise<CameraPermissionState>;
  getPhoto: () => Promise<{ dataUrl?: string; format?: string }>;
  now?: () => Date;
}

export type NativePhotoResult =
  | { supported: true; file: File }
  | { supported: false; reason: 'web' | 'denied' | 'cancelled' | 'no-data' };

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
};

/** Builds an uploadable File from a camera data URL; null when the data URL is not an image payload. */
export function dataUrlToFile(dataUrl: string, now: Date = new Date()): File | null {
  const m = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!m) return null;
  const mime = (m[1] as string).toLowerCase();
  const ext = EXT_BY_MIME[mime];
  if (!ext) return null;
  const binary = atob(m[2] as string);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  return new File([bytes], `camera-${stamp}.${ext}`, { type: mime, lastModified: now.getTime() });
}

/**
 * Takes one photo with the device camera. Permission is checked first and
 * requested once when not granted; a refusal is reported as `denied` and the
 * camera never opens. A user cancel is reported, never thrown.
 */
export async function captureNativePhoto(deps: NativeCameraDeps): Promise<NativePhotoResult> {
  if (!deps.isNative()) return { supported: false, reason: 'web' };
  let perm = await deps.checkPermissions();
  if (perm.camera !== 'granted') perm = await deps.requestPermissions();
  if (perm.camera !== 'granted') return { supported: false, reason: 'denied' };
  let photo: { dataUrl?: string; format?: string };
  try {
    photo = await deps.getPhoto();
  } catch {
    return { supported: false, reason: 'cancelled' };
  }
  if (!photo.dataUrl) return { supported: false, reason: 'no-data' };
  const file = dataUrlToFile(photo.dataUrl, deps.now ? deps.now() : new Date());
  if (!file || file.size === 0) return { supported: false, reason: 'no-data' };
  return { supported: true, file };
}
