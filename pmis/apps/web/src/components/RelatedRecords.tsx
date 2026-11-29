import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useRelatedRecords } from '@/api/p4c';
import { useRegisterLinkCatalogue } from '@/api/registerLinks';

/** 0324: the records this record names and the records that name it, read from the link fields (one reader on the server, nothing stored).
 *  Shown only when there is something to show; a group the caller may not read is not sent. */
export function RelatedRecords({ registerKey, entityId, siteId, siteCode }: { registerKey: string; entityId: string; siteId?: string | null; siteCode?: string | null }) {
  const { t } = useTranslation();
  const q = useRelatedRecords(registerKey, entityId);
  const groups = q.data ?? [];
  // L6: every active declared link that points at this register can start a new record of the other register with the link already filled
  const incoming = (useRegisterLinkCatalogue().data?.links ?? []).filter((l) => l.to_register === registerKey && l.enabled !== false);
  if (q.isError || (groups.length === 0 && incoming.length === 0)) return null;
  const newUrl = (from: string, field: string) => {
    const p = new URLSearchParams({ record: 'new', link_field: field, link_to: entityId });
    if (siteId) { p.set('link_site', siteId); if (siteCode) p.set('link_site_code', siteCode); }
    p.set('link_label', `${t(`related.register.${registerKey}`, { defaultValue: registerKey })}${siteCode ? ` (${siteCode})` : ''}`);
    return `/registers/${from}?${p.toString()}`;
  };
  return (
    <section aria-labelledby="rs-related" data-testid="reg-section-related" className="space-y-2">
      <h3 id="rs-related" className="font-semibold">{t('related.title')}</h3>
      <ul className="space-y-2 text-sm">
        {groups.map((g) => (
          <li key={`${g.direction}-${g.register_key}-${g.field}`} data-testid={`reg-related-${g.direction}-${g.register_key}`}>
            <div className="text-mute">{t(`related.${g.direction}`)} {t(`related.register.${g.register_key}`, { defaultValue: g.register_key })}</div>
            <ul className="ms-3 space-y-1">
              {g.items.map((i) => (
                <li key={i.record_id} className="flex flex-wrap gap-x-3">
                  <Link className="mono underline" to={`/registers/${g.register_key}?record=${i.record_id}`}>{i.title}</Link>
                  <span className="text-mute">{t(`regState.${i.state}`, { defaultValue: i.state })}</span>
                  {g.register_key === 'change_control' && g.direction === 'from' && ['entry', 'in_review', 'in_approval'].includes(i.state) && <span className="chip bg-waitBg text-waitInk" data-testid="reg-change-pending">{t('related.change_pending')}</span>}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {incoming.length > 0 && (
        <div className="flex flex-wrap gap-2" data-testid="reg-related-new">
          {incoming.map((l) => (
            <Link key={`${l.from_register}-${l.field}`} className="btn" to={newUrl(l.from_register, l.field)} data-testid={`reg-related-new-${l.from_register}-${l.field}`}>
              {t('related.new_linked', { register: t(`related.register.${l.from_register}`, { defaultValue: l.from_register }) })}
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
