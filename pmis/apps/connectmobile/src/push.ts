/**
 * ConnectMobile push and realtime contract: APNs/FCM registration and
 * payload rules. Payloads carry IDs and type only (settings.notifications
 * .pushPayloadIdsOnly is a literal true); the content is fetched after auth,
 * so a notification never leaks record content to the lock screen or the push
 * provider. Quiet hours and the kill switch are enforced on the device and
 * mirrored on the server side by the same settings.
 */
import type { ConnectMobileSettings } from './settings.js';

/** The only fields a push payload may carry. */
export interface PushPayload {
  type: string;
  entityId: string;
  /** Deep-link target, an app route id, never record content. */
  routeId: string;
}

/** Validate an outgoing payload against the IDs-only rule; returns null when it carries anything else. */
export function idsOnlyPayload(raw: Record<string, unknown>): PushPayload | null {
  const keys = Object.keys(raw).sort();
  if (keys.length !== 3 || !('type' in raw) || !('entityId' in raw) || !('routeId' in raw)) return null;
  if (typeof raw.type !== 'string' || typeof raw.entityId !== 'string' || typeof raw.routeId !== 'string') return null;
  return { type: raw.type, entityId: raw.entityId, routeId: raw.routeId };
}

/**
 * Whether a notification fires now: enabled, no kill switch, outside quiet hours.
 * The quiet window itself ("HH:MM" local) is the user's server-side preference,
 * passed in here; the settings contract only carries whether quiet hours apply.
 */
export function shouldDeliver(
  settings: ConnectMobileSettings,
  localHourMinute: string,
  quietFrom: string | null = null,
  quietTo: string | null = null,
): boolean {
  if (!settings.enabled || settings.killSwitch) return false;
  if (!settings.notifications.pushEnabled) return false;
  if (!settings.notifications.quietHoursEnabled) return true;
  if (!quietFrom || !quietTo || quietFrom === quietTo) return true;
  const t = localHourMinute;
  if (quietFrom < quietTo) return t < quietFrom || t >= quietTo;
  return t >= quietTo && t < quietFrom;
}

/** Realtime transport states; push is the fallback while the socket is down. */
export type RealtimeState = 'connecting' | 'live' | 'push_only' | 'off';

export function realtimeFor(settings: ConnectMobileSettings, socketUp: boolean): RealtimeState {
  if (!settings.enabled || settings.killSwitch) return 'off';
  return socketUp ? 'live' : settings.notifications.pushEnabled ? 'push_only' : 'off';
}

/** The server doors of the device token registry (migration 9732). */
export const PUSH_REGISTER_PATH = '/connect-mobile/push/register';
export const PUSH_UNREGISTER_PATH = '/connect-mobile/push/unregister';
export const SYNC_ACTIONS_PATH = '/connect-mobile/sync/actions';


