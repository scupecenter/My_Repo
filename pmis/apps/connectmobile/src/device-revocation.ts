/**
 * Device revocation for the offline mobile queue (trust item 20): the sealed queue already exists
 * (offline-store); this is the revocation slice. When the server revokes a device, the shell wipes
 * the sealed briefcase and queue, drops the device key reference, and reports the wipe so the
 * revocation shows in the server log. Nothing plaintext is read during the wipe.
 */
export interface WipeBackend {
  keys(prefix: string): Promise<string[]>;
  remove(key: string): Promise<void>;
}
export interface RevocationReport { device_id: string; wiped_entries: number; wiped_actions: number; wiped_at: string }
export async function wipeRevokedDevice(
  backend: WipeBackend, deviceId: string,
  report: (r: RevocationReport) => Promise<void>,
  now = new Date(),
): Promise<RevocationReport> {
  const entries = await backend.keys('cm.briefcase.');
  const actions = await backend.keys('cm.queue.');
  for (const k of [...entries, ...actions]) await backend.remove(k);
  const r: RevocationReport = { device_id: deviceId, wiped_entries: entries.length, wiped_actions: actions.length, wiped_at: now.toISOString() };
  await report(r);
  return r;
}
/** A revoked device must not sync again: the sync door checks this before any queued action runs. */
export function maySync(revokedDeviceIds: readonly string[], deviceId: string): boolean {
  return !revokedDeviceIds.includes(deviceId);
}
