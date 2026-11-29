import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import type { SiteDetail } from '@/api/types';
import { hasGrant, isAdmin } from '@/lib/perm';
import { SiteAdminEdit } from './SiteAdminEdit';
import { SiteFields } from './SiteFields';
import { SiteIdentity } from './SiteIdentity';

/**
 * N-006: the three stacked cards of the site page (Site identity, Edit (admin), Site details) in one compact card with tabs. Every panel stays mounted
 * and is only hidden, so a form that is half filled keeps its text (and its unsaved-changes guard) when the person looks at another tab. A tab shows only
 * when its panel has something to show for this person, by the same rules the three parts already use.
 */
export function SiteHeaderCard({ site }: { site: SiteDetail }) {
  const { t } = useTranslation();
  const me = useMe(true).data;
  const identity = !!me && (isAdmin(me) || hasGrant(me, 'create') || hasGrant(me, 'edit'));
  const admin = !!site.can_admin_edit || !!site.admin_edits?.items.length;
  const details = ((site.custom_fields ?? []) as unknown[]).length > 0;
  const tabs = [
    ...(identity ? [{ id: 'identity', label: t('siteHeader.identity') }] : []),
    ...(admin ? [{ id: 'admin', label: t('siteHeader.admin') }] : []),
    ...(details ? [{ id: 'details', label: t('siteHeader.details') }] : []),
  ];
  const [pick, setPick] = useState('');
  const cur = tabs.some((x) => x.id === pick) ? pick : tabs[0]?.id ?? '';
  if (!tabs.length) return null;
  const panel = (id: string, body: React.ReactNode) => <div role="tabpanel" id={`site-header-panel-${id}`} data-testid={`site-header-panel-${id}`} hidden={cur !== id}>{body}</div>;
  return (
    <section className="card my-3 p-2" data-testid="site-header-card">
      {tabs.length > 1 && (
        <div role="tablist" aria-label={t('siteHeader.label')} className="mb-1 flex gap-1">
          {tabs.map((x) => (
            <button key={x.id} type="button" role="tab" aria-selected={cur === x.id} aria-controls={`site-header-panel-${x.id}`} data-testid={`site-header-tab-${x.id}`} onClick={() => setPick(x.id)}
              className={`rounded-md px-3 py-1 text-sm font-semibold ${cur === x.id ? 'bg-accentSoft text-accentText' : 'text-mute hover:text-ink'}`}>{x.label}</button>
          ))}
        </div>
      )}
      {identity && panel('identity', <SiteIdentity site={site} />)}
      {admin && panel('admin', <SiteAdminEdit site={site} />)}
      {details && panel('details', <SiteFields site={site} />)}
    </section>
  );
}
