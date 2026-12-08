/** The first screen a session state lands on; the shell never routes around it. */
export function homeScreenFor(state, settings) {
    if (!settings.enabled || settings.killSwitch || state.kind === 'revoked')
        return 'killed';
    switch (state.kind) {
        case 'signedOut':
        case 'signingIn':
            return 'signIn';
        case 'registeringDevice':
            return 'deviceSetup';
        case 'locked':
            return 'locked';
        case 'active':
            return 'home';
    }
}
/** Device cap: a new registration is refused when the user is already at the limit (oldest must be retired first). */
export function canRegisterDevice(settings, existing) {
    if (!settings.enabled)
        return { ok: false, reason: 'disabled' };
    if (settings.killSwitch)
        return { ok: false, reason: 'kill_switch' };
    if (existing.length >= settings.auth.maxDevicesPerUser)
        return { ok: false, reason: 'device_limit' };
    return { ok: true };
}
/** Unlock rule: biometrics when required, PIN only when the settings allow it as a fallback. */
export function unlockMethods(settings) {
    const m = [];
    if (settings.auth.biometricRequired)
        m.push('biometric');
    if (settings.auth.pinFallbackAllowed)
        m.push('pin');
    if (m.length === 0)
        m.push('biometric', 'pin');
    return m;
}
/** Idle lock: the session locks after the configured minutes; a locked session keeps its data and pending work. */
export function idleLockAt(settings, lastActiveAt) {
    return new Date(Date.parse(lastActiveAt) + settings.auth.sessionIdleLockMinutes * 60_000).toISOString();
}
