import { describe, expect, it, vi } from 'vitest';
import { captureNativePhoto, dataUrlToFile, type NativeCameraDeps } from './nativeCamera';

// A 1x1 JPEG header payload (bytes only need to round-trip).
const JPEG_B64 = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==';
const DATA_URL = `data:image/jpeg;base64,${JPEG_B64}`;

const deps = (over: Partial<NativeCameraDeps> = {}): NativeCameraDeps => ({
  isNative: () => true,
  checkPermissions: async () => ({ camera: 'granted' }),
  requestPermissions: async () => ({ camera: 'granted' }),
  getPhoto: async () => ({ dataUrl: DATA_URL, format: 'jpeg' }),
  now: () => new Date('2026-12-16T10:30:00.000Z'),
  ...over,
});

describe('captureNativePhoto (native camera wired to an uploadable File)', () => {
  it('granted permission: captures and returns a real File with the photo bytes', async () => {
    const r = await captureNativePhoto(deps());
    expect(r.supported).toBe(true);
    if (!r.supported) return;
    expect(r.file.name).toBe('camera-2026-12-16T10-30-00-000Z.jpg');
    expect(r.file.type).toBe('image/jpeg');
    const bytes = new Uint8Array(await r.file.arrayBuffer());
    expect(bytes.length).toBe(r.file.size);
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]); // JPEG magic, the server sniff agrees
  });
  it('permission not yet granted: requests once, then captures', async () => {
    const request = vi.fn(async () => ({ camera: 'granted' }));
    const r = await captureNativePhoto(deps({ checkPermissions: async () => ({ camera: 'prompt' }), requestPermissions: request }));
    expect(request).toHaveBeenCalledTimes(1);
    expect(r.supported).toBe(true);
  });
  it('permission denied: the camera never opens', async () => {
    const getPhoto = vi.fn(async () => ({ dataUrl: DATA_URL }));
    const r = await captureNativePhoto(deps({ checkPermissions: async () => ({ camera: 'denied' }), requestPermissions: async () => ({ camera: 'denied' }), getPhoto }));
    expect(r).toEqual({ supported: false, reason: 'denied' });
    expect(getPhoto).not.toHaveBeenCalled();
  });
  it('web: not supported, no permission prompt, no capture', async () => {
    const check = vi.fn(async () => ({ camera: 'granted' }));
    const r = await captureNativePhoto(deps({ isNative: () => false, checkPermissions: check }));
    expect(r).toEqual({ supported: false, reason: 'web' });
    expect(check).not.toHaveBeenCalled();
  });
  it('user cancel is reported, never thrown', async () => {
    const r = await captureNativePhoto(deps({ getPhoto: async () => { throw new Error('User cancelled photos app'); } }));
    expect(r).toEqual({ supported: false, reason: 'cancelled' });
  });
  it('dataUrlToFile refuses non-image payloads', () => {
    expect(dataUrlToFile('data:text/html;base64,PHNjcmlwdD4=')).toBeNull();
    expect(dataUrlToFile('not a data url')).toBeNull();
  });
});
