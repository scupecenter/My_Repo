export const MAX_TRIES = 5;
/** Kinds that must never be queued offline (approvals and security changes). */
export const ONLINE_ONLY_KINDS = new Set([
    'approval_decide',
    'role_change',
    'security_setting_change',
    'project_membership_change',
]);
export const canQueueOffline = (kind) => !ONLINE_ONLY_KINDS.has(kind);
/** Same ordering/blocking rules as fieldSync.syncOutbox, storage-agnostic for SQLite on device. */
export async function syncActions(store, send) {
    const res = { sent: 0, attention: 0, stopped: null };
    const all = [...(await store.list())].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
    const blocked = new Set(all.filter((a) => a.state === 'attention').map((a) => a.groupId));
    for (const a of all) {
        if (a.state !== 'waiting')
            continue;
        if (!canQueueOffline(a.kind)) {
            await store.put({ ...a, state: 'attention', reason: 'online_only' });
            blocked.add(a.groupId);
            res.attention++;
            continue;
        }
        if (blocked.has(a.groupId)) {
            await store.put({ ...a, state: 'attention', reason: 'earlier_failed', message: undefined });
            res.attention++;
            continue;
        }
        const out = await send(a);
        if (out.kind === 'ok' || out.kind === 'skip') {
            await store.put({
                ...a,
                state: 'done',
                reason: undefined,
                message: out.kind === 'skip' ? out.note : undefined,
            });
            res.sent++;
        }
        else if (out.kind === 'refused') {
            await store.put({ ...a, state: 'attention', reason: out.reason, message: out.message });
            blocked.add(a.groupId);
            res.attention++;
        }
        else if (out.kind === 'auth') {
            res.stopped = 'auth';
            return res;
        }
        else {
            const tries = a.tries + 1;
            if (tries >= MAX_TRIES) {
                await store.put({ ...a, tries, state: 'attention', reason: 'retries_exhausted' });
                blocked.add(a.groupId);
                res.attention++;
            }
            else {
                await store.put({ ...a, tries });
                res.stopped = 'offline';
                return res;
            }
        }
    }
    return res;
}
