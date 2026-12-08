/** Validate an outgoing payload against the IDs-only rule; returns null when it carries anything else. */
export function idsOnlyPayload(raw) {
    const keys = Object.keys(raw).sort();
    if (keys.length !== 3 || !('type' in raw) || !('entityId' in raw) || !('routeId' in raw))
        return null;
    if (typeof raw.type !== 'string' || typeof raw.entityId !== 'string' || typeof raw.routeId !== 'string')
        return null;
    return { type: raw.type, entityId: raw.entityId, routeId: raw.routeId };
}
/**
 * Whether a notification fires now: enabled, no kill switch, outside quiet hours.
 * The quiet window itself ("HH:MM" local) is the user's server-side preference,
 * passed in here; the settings contract only carries whether quiet hours apply.
 */
export function shouldDeliver(settings, localHourMinute, quietFrom = null, quietTo = null) {
    if (!settings.enabled || settings.killSwitch)
        return false;
    if (!settings.notifications.pushEnabled)
        return false;
    if (!settings.notifications.quietHoursEnabled)
        return true;
    if (!quietFrom || !quietTo || quietFrom === quietTo)
        return true;
    const t = localHourMinute;
    if (quietFrom < quietTo)
        return t < quietFrom || t >= quietTo;
    return t >= quietTo && t < quietFrom;
}
export function realtimeFor(settings, socketUp) {
    if (!settings.enabled || settings.killSwitch)
        return 'off';
    return socketUp ? 'live' : settings.notifications.pushEnabled ? 'push_only' : 'off';
}
