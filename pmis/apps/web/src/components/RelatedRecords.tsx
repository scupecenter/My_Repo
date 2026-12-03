import { Link } from 'react-router-dom';
import { PeekLink } from './PeekLink';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { relatedPage, useRelatedRecords } from '@/api/p4c';
import type { components } from '@/api/schema';

type Group = components['schemas']['RelatedRecordGroup'];
type Item = Group['items'][number];

/** 0324: the records this record names and the records that name it, read from the link fields (one reader on the server, nothing stored).
 *  Shown only when there is something to show; a group the caller may not read is not sent. */
export function RelatedRecords({ registerKey, entityId }: { registerKey: string; entityId: string }) {
  const { t } = useTranslation();
  const q = useRelatedRecords(registerKey, entityId);
  const groups = q.data ?? [];
  // LH-2: the pages loaded with "Show more", by group
  const [more, setMore] = useState<Record<string, Item[]>>({});
  const [busy, setBusy] = useState('');
  if (q.isError || groups.length === 0) return null;
  const load = async (g: Group, gk: string) => {
    setBusy(gk);
    try { const next = await relatedPage(registerKey, entityId, gk, g.items.length + (more[gk]?.length ?? 0)); setMore((m) => ({ ...m, [gk]: [...(m[gk] ?? []), ...next] })); } finally { setBusy(''); }
  };
  return (
    <section aria-labelledby="rs-related" data-testid="reg-section-related" className="space-y-2">
      <h3 id="rs-related" className="font-semibold">{t('related.title')}</h3>
      <ul className="space-y-2 text-sm">
        {groups.map((g) => {
          const gk = `${g.direction}:${g.register_key}:${g.field}`;
          const items = [...g.items, ...(more[gk] ?? [])];
          const left = g.total - items.length;
          return (
          <li key={gk} data-testid={`reg-related-${g.direction}-${g.register_key}`}>
            <div className="text-mute">{t(`related.${g.direction}`)} {t(`related.register.${g.register_key}`, { defaultValue: g.register_key })} <span className="chip bg-card2 text-mute" data-testid={`reg-related-count-${g.direction}-${g.register_key}`}>{g.capped ? `${g.total}+` : g.total}</span></div>
            <ul className="ms-3 space-y-1">
              {items.map((i) => (
                <li key={i.record_id} className="flex flex-wrap gap-x-3">
                  <PeekLink className="mono underline" registerKey={g.register_key} id={i.record_id} label={`${t(`related.register.${g.register_key}`, { defaultValue: g.register_key })}: ${i.title}`}>{i.title}</PeekLink>
                  <span className="text-mute">{t(`regState.${i.state}`, { defaultValue: i.state })}</span>
                  {g.register_key === 'change_control' && g.direction === 'from' && ['entry', 'in_review', 'in_approval'].includes(i.state) && <span className="chip bg-waitBg text-waitInk" data-testid="reg-change-pending">{t('related.change_pending')}</span>}
                </li>
              ))}
            </ul>
            {left > 0 && <button type="button" className="btn ms-3 mt-1 min-h-8 text-xs" disabled={busy === gk} data-testid={`reg-related-more-${g.direction}-${g.register_key}`} onClick={() => void load(g, gk)}>{t('related.show_more', { count: left })}</button>}
          </li>
          );
        })}
      </ul>
    </section>
  );
}
