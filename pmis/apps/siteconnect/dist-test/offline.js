/** What a new fetch may store under the settings; approvals and security doors are never briefcase content. */
export function mayStore(settings, entry, state) {
    if (!settings.enabled || !settings.offline.enabled)
        return { ok: false, reason: 'offline_off' };
    if (settings.offline.attachmentPolicy === 'none' && entry.attachmentLevel !== 'none')
        return { ok: false, reason: 'attachments_off' };
    if (settings.offline.attachmentPolicy === 'thumbnails' && entry.attachmentLevel === 'full')
        return { ok: false, reason: 'attachments_off' };
    if (state.totalBytes + entry.sizeBytes > settings.offline.maxBriefcaseMb * 1024 * 1024)
        return { ok: false, reason: 'over_budget' };
    return { ok: true };
}
/** Entries past the horizon, oldest fetch first; the shell deletes these on every sync pass. */
export function evictable(settings, state, now) {
    const cutoff = Date.parse(now) - settings.offline.briefcaseHorizonDays * 86_400_000;
    return state.entries
        .filter((e) => Date.parse(e.fetchedAt) < cutoff)
        .sort((a, b) => (a.fetchedAt < b.fetchedAt ? -1 : 1));
}
/** Wi-Fi-only rule: a sync pass starts only when the network allows it under the settings. */
export function syncAllowedOn(settings, network) {
    if (network === 'none')
        return false;
    if (settings.offline.wifiOnlySync && network !== 'wifi')
        return false;
    return true;
}
/** Kill-switch rule: the switch stops sync and sign-in but the briefcase and the queue are preserved. */
export function onKillSwitch(state) {
    return { ...state };
}
