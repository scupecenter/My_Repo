import type { TFunction } from 'i18next';
import type { Me } from '@/api/types';
import { isAdmin } from '@/lib/perm';

export interface QuickCreateItem { key: string; to: string; label: string }

/** What the + of the top bar and the command bar offer to start: the same list and the same rights, read from the menu the person is allowed. */
export function quickCreateItems(me: Me | undefined, allowed: Set<string>, t: TFunction): QuickCreateItem[] {
  const canSite = isAdmin(me) || !!me?.effective.grants.some((g) => g.module_key === 'sites' && (g.action as string) === 'create');
  return [
    canSite ? { key: 'site', to: '/sites/new', label: t('top.qc_site') } : null,
    allowed.has('status_updates') ? { key: 'status', to: '/status-updates', label: t('top.qc_status') } : null,
    allowed.has('messages') ? { key: 'message', to: '/messages', label: t('top.qc_message') } : null,
    allowed.has('absence') ? { key: 'absence', to: '/absence', label: t('top.qc_absence') } : null,
  ].filter((x): x is QuickCreateItem => x !== null);
}
