/**
 * N-132: where and when the in-app camera took a photo. The fix travels with the File object (a WeakMap, so it is never sent by accident for a
 * file chosen from the gallery) and the upload hooks add it to the form as in_app_camera, device_lat, device_lon, device_accuracy_m, captured_at.
 */
export type DeviceFix = { lat: number | null; lon: number | null; accuracy_m: number | null; captured_at: string };
const FIXES = new WeakMap<File, DeviceFix>();
export const tagDevice = (f: File, fix: DeviceFix): File => { FIXES.set(f, fix); return f; };
export const deviceOf = (f: File): DeviceFix | undefined => FIXES.get(f);
export function appendDevice(form: FormData, f: File): void {
  const d = FIXES.get(f);
  if (!d) return;
  form.append('in_app_camera', 'true');
  if (!form.has('capture_source')) form.append('capture_source', 'camera');
  if (d.lat != null && d.lon != null) { form.append('device_lat', String(d.lat)); form.append('device_lon', String(d.lon)); }
  if (d.accuracy_m != null) form.append('device_accuracy_m', String(d.accuracy_m));
  form.append('captured_at', d.captured_at);
}
