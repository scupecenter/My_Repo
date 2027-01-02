/** ARCH46-44: one notifications unit; mobile push is a channel of it, and one
 * declared archive/delete policy applies to every channel. Pure policy, unit-tested. */
export interface RetentionPolicy { enabled: boolean; archiveAfterDays: number; purgeAfterDays: number;
  neverPurgeUnread: boolean; legalHoldKinds: string[] }
export const DEFAULT_RETENTION: RetentionPolicy = { enabled: true, archiveAfterDays: 90,
  purgeAfterDays: 365, neverPurgeUnread: true, legalHoldKinds: [] };
export type RetentionAction = 'keep' | 'archive' | 'purge';
export function retentionAction(n: { kind: string; read: boolean; ageDays: number; archivedDays: number | null },
  p: RetentionPolicy = DEFAULT_RETENTION): RetentionAction {
  if (!p.enabled || p.legalHoldKinds.includes(n.kind)) return 'keep';
  if (n.archivedDays !== null)
    return n.archivedDays >= p.purgeAfterDays && (n.read || !p.neverPurgeUnread) ? 'purge' : 'keep';
  return n.read && n.ageDays >= p.archiveAfterDays ? 'archive' : 'keep';
}
export const NOTIFICATION_CHANNELS = ['in_app', 'email', 'push', 'sms', 'chat'] as const;
