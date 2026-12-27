/**
 * Device revocation for the offline mobile queue (trust item 20): a revoked
 * device must not sync again. The sync door checks this before any queued
 * action runs, so no queued action is sent for a revoked device.
 */
export function maySync(revokedDeviceIds: readonly string[], deviceId: string): boolean {
  return !revokedDeviceIds.includes(deviceId);
}
