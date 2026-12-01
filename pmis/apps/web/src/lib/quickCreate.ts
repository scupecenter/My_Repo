import type { TFunction } from 'i18next';
import type { Me, RegisterRecord } from '@/api/types';
import { isAdmin } from '@/lib/perm';
import type { RecRef } from '@/lib/recordMemory';

export interface QuickCreateItem { key: string; to: string; label: string }

/**
 * UX-1: the record the person is looking at, read from the address (a site page) and the record memory the sidebar already keeps. Null when the page is
 * not a site the memory knows. Only the New message form takes a prefill today (the subject); the other create pages open as before.
 */
export function siteContext(pathname: string, recent: readonly RecRef[]): { code: string; name: string } | null {
  const id = /^\/sites\/([^/]+)/.exec(pathname)?.[1];
  if (!id || id === 'new') return null;
  const r = recent.find((x) => x.id === id);
  return r ? { code: r.code, name: r.name } : null;
}

/** What the + of the top bar and the command bar offer to start: the same list and the same rights, read from the menu the person is allowed. */
export function quickCreateItems(me: Me | undefined, allowed: Set<string>, t: TFunction, site?: { code: string; name: string } | null): QuickCreateItem[] {
  const canSite = isAdmin(me) || !!me?.effective.grants.some((g) => g.module_key === 'sites' && (g.action as string) === 'create');
  return [
    canSite ? { key: 'site', to: '/sites/new', label: t('top.qc_site') } : null,
    allowed.has('status_updates') ? { key: 'status', to: '/status-updates', label: t('top.qc_status') } : null,
    allowed.has('messages') ? { key: 'message', to: site ? `/messages?new=1&subject=${encodeURIComponent(`${site.code} ${site.name}`.trim())}` : '/messages', label: site ? `${t('top.qc_message')} · ${site.code}` : t('top.qc_message') } : null,
    allowed.has('absence') ? { key: 'absence', to: '/absence', label: t('top.qc_absence') } : null,
  ].filter((x): x is QuickCreateItem => x !== null);
}

/**
 * UX-1: which claim commands the command bar may show for the record the person is on. The same rule as the record drawer: Claim only for a person the server
 * allows to review or approve, on a group level nobody has claimed yet; Release only for the person who holds the claim. No record loaded, none shown.
 */
export function recordClaimOps(record: RegisterRecord | undefined, meId: string | undefined): ('claim' | 'release')[] {
  if (!record) return [];
  const can = (a: string) => !!record.allowed_actions?.includes(a as never);
  const by = record.ball_in_court?.claimed_by;
  const ops: ('claim' | 'release')[] = [];
  if ((can('review') || can('approve')) && !by && (record.ball_in_court?.holders.length ?? 0) > 1) ops.push('claim');
  if (by && meId !== undefined && by.id === meId) ops.push('release');
  return ops;
}
