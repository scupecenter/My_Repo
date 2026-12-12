import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { relatedPage, useRelatedRecords } from '@/api/p4c';
import { useRegisterLinkCatalogue } from '@/api/registerLinks';
import { useRef, useState } from 'react';
import { useLabelOps, useLabels } from '@/api/labels';
import type { components } from '@/api/schema';

const LABEL_CONCURRENCY = 4;
type Group = components['schemas']['RelatedRecordGroup'];
type Item = Group['items'][number];

/** 0324: the records this record names and the records that name it, read from the link fields (one reader on the server, nothing stored).
 *  Shown only when there is something to show; a group the caller may not read is not sent. */
export function RelatedRecords({ registerKey, entityId, siteId, siteCode }: { registerKey: string; entityId: string; siteId?: string | null; siteCode?: string | null }) {
  const { t } = useTranslation();
  const q = useRelatedRecords(registerKey, entityId);
  const groups = q.data ?? [];
  // L6: every active declared link that points at this register can start a new record of the other register with the link already filled
  const incoming = (useRegisterLinkCatalogue().data?.links ?? []).filter((l) => l.to_register === registerKey && l.enabled !== false);
  // LH-2: the pages loaded with "Show more", by group
  const [more, setMore] = useState<Record<string, Item[]>>({});
  const [busy, setBusy] = useState('');
  const labels = useLabels();
  const ops = useLabelOps();
  const [pick, setPick] = useState('');
  const [result, setResult] = useState<{ done: number; failed: number; total: number; stopped: boolean; unreadPages: number } | null>(null);
  const [progress, setProgress] = useState<{ done: number; failed: number; total: number } | null>(null);
  const stopRef = useRef(false);
  if (q.isError || (groups.length === 0 && incoming.length === 0)) return null;
  const newUrl = (from: string, field: string) => {
    const p = new URLSearchParams({ record: 'new', link_field: field, link_to: entityId });
    if (siteId) { p.set('link_site', siteId); if (siteCode) p.set('link_site_code', siteCode); }
    p.set('link_label', `${t(`related.register.${registerKey}`, { defaultValue: registerKey })}${siteCode ? ` (${siteCode})` : ''}`);
    return `/registers/${from}?${p.toString()}`;
  };
  // LNK-S2: one of my labels on every linked record (the pages not yet loaded are read first); a record I cannot read is not in the reader, so it is not labelled.
  // Each assign is its own try/catch with a small concurrency (4). The result is always visible: done, failed and, when Stop was pressed, not tried.
  const labelAll = async () => {
    if (!pick) return;
    stopRef.current = false;
    setBusy('label'); setResult(null); setProgress(null);
    let done = 0, failed = 0, total = 0, unreadPages = 0;
    try {
      const targets = new Map<string, { id: string; context: string }>();
      for (const g of groups) {
        const gk = `${g.direction}:${g.register_key}:${g.field}`;
        let all = [...g.items, ...(more[gk] ?? [])];
        while (all.length < g.total) {
          let next: Item[] = [];
          try { next = await relatedPage(registerKey, entityId, gk, all.length); } catch { unreadPages += 1; break; }
          if (next.length === 0) break;
          all = [...all, ...next];
        }
        for (const i of all) targets.set(`${g.register_key}:${i.record_id}`, { id: i.record_id, context: g.register_key });
      }
      const queue = [...targets.values()];
      total = queue.length;
      const worker = async () => {
        for (;;) {
          if (stopRef.current) return;
          const x = queue.shift();
          if (!x) return;
          try { await ops.assign.mutateAsync({ id: pick, kind: 'register_record', ref_id: x.id, context: x.context, on: true }); done += 1; } catch { failed += 1; }
          setProgress({ done, failed, total });
        }
      };
      await Promise.all(Array.from({ length: Math.min(LABEL_CONCURRENCY, Math.max(1, queue.length)) }, () => worker()));
      setResult({ done, failed, total, stopped: stopRef.current, unreadPages });
    } finally { setBusy(''); setProgress(null); }
  };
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
                  <Link className="mono underline" to={`/registers/${g.register_key}?record=${i.record_id}`}>{i.title}</Link>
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
      {groups.length > 0 && labels.data && labels.data.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="reg-related-label">
          <select className="input min-h-8" aria-label={t('related.label_pick')} data-testid="reg-related-label-pick" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">{t('related.label_pick')}</option>
            {labels.data.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          <button type="button" className="btn min-h-8" disabled={!pick || busy === 'label'} data-testid="reg-related-label-all" onClick={() => void labelAll()}>{t('related.label_all')}</button>
          {busy === 'label' && <button type="button" className="btn min-h-8" data-testid="reg-related-label-stop" onClick={() => { stopRef.current = true; }}>{t('related.label_stop')}</button>}
          {progress && <span className="text-mute" role="status" data-testid="reg-related-label-progress">{t('related.label_progress', { done: progress.done + progress.failed, total: progress.total })}</span>}
          {result && <span className={result.failed > 0 || result.stopped || result.unreadPages > 0 ? 'text-lateInk' : 'text-mute'} role="status" data-testid="reg-related-label-done">{t('related.label_result', { done: result.done, failed: result.failed, left: result.total - result.done - result.failed })}{result.unreadPages > 0 ? ` ${t('related.label_unread', { count: result.unreadPages })}` : ''}</span>}
        </div>
      )}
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
