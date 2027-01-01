import { Download } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useRegisterLinkHealth, type RegisterLinkHealth } from '@/api/p4c';
import { useLinkReferenceHealth } from '@/api/engines';
import { useRegisterDefs } from '@/api/registers';
import { applyLinkMapping, fetchLinkMappingQueue, reenforceRegisterLinks, useRegisterLinkCatalogue } from '@/api/registerLinks';
import { Select } from '@/components/ui/Select';

type Show = 'all' | 'broken' | 'empty' | 'healthy';
const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

/**
 * L3 / LH-12: the link health page (Settings > Registers > Link health, System Admin). One row per declared link with the records that hold a link, the broken
 * ones (the id is no current record of the target) and the ones with no link yet. Filter by state, search, worst first, export the table as CSV; up to 20 example
 * records of each kind open in their register in one click. Read only: a record is fixed through its own form, so the fix is versioned and audited like any edit.
 * Shows nothing for a user who may not read it.
 */
export function LinkHealthPanel() {
  const { t, i18n } = useTranslation();
  const q = useRegisterLinkHealth();
  const defs = useRegisterDefs();
  const cat = useRegisterLinkCatalogue();
  const [show, setShow] = useState<Show>('all');
  const [search, setSearch] = useState('');
  const ar = i18n.language === 'ar';
  const nameOf = (k: string) => { const d = (defs.data ?? []).find((x) => x.register_key === k); return d ? (ar && d.name_ar) || d.name_en : k; };
  const flags = useMemo(() => new Map((cat.data?.links ?? []).map((l) => [`${l.from_register}-${l.field}`, l])), [cat.data]);
  const items = q.data ?? [];
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    const keep = (l: RegisterLinkHealth) => (show === 'all' || (show === 'broken' && l.orphan_rows > 0) || (show === 'empty' && l.empty_rows > 0) || (show === 'healthy' && l.orphan_rows === 0))
      && (!s || `${l.register_key} ${l.field_code} ${l.target_register} ${nameOf(l.register_key)} ${nameOf(l.target_register)}`.toLowerCase().includes(s));
    return items.filter(keep).sort((a, b) => b.orphan_rows - a.orphan_rows || b.empty_rows - a.empty_rows || a.register_key.localeCompare(b.register_key));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- check run keyed by items/show/search/defs/language; the runner identity must not retrigger it
  }, [items, show, search, defs.data, i18n.language]);
  if (q.isLoading || q.isError || !q.data) return null;
  const total = items.reduce((n, l) => ({ rows: n.rows + l.rows, val: n.val + l.with_value, bad: n.bad + l.orphan_rows, empty: n.empty + l.empty_rows }), { rows: 0, val: 0, bad: 0, empty: 0 });
  const exportCsv = () => {
    const head = ['register', 'field', 'target', 'records', 'with_link', 'broken', 'no_link', 'enabled', 'check_on_save'];
    const lines = [head.join(','), ...rows.map((l) => { const f = flags.get(`${l.register_key}-${l.field_code}`); return [l.register_key, l.field_code, l.target_register, l.rows, l.with_value, l.orphan_rows, l.empty_rows, f?.enabled === false ? 'no' : 'yes', f?.enforce ? 'yes' : 'no'].map(csvCell).join(','); })];
    const url = URL.createObjectURL(new Blob([`\ufeff${lines.join('\n')}\n`], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'link-health.csv'; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <div className="card space-y-3 p-4" data-testid="link-health-panel">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-bold">{t('links.health_title')}</h2>
        <span className="chip" data-testid="link-health-total-links">{t('links.health_links', { n: items.length })}</span>
        <span className={`chip ${total.bad > 0 ? 'bg-lateBg text-lateInk' : ''}`} data-testid="link-health-total-broken">{t('links.health_orphans', { n: total.bad })}</span>
        <span className="chip" data-testid="link-health-total-empty">{t('links.health_empty', { n: total.empty })}</span>
        <button type="button" className="btn ms-auto px-2 py-1" data-testid="link-health-export" title={t('links.health_export')} aria-label={t('links.health_export')} onClick={exportCsv}><Download size={14} /></button>
      </div>
      <p className="text-sm text-mute">{t('links.health_hint')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input w-56" data-testid="link-health-search" aria-label={t('links.health_search')} placeholder={t('links.health_search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select className="input w-44" data-testid="link-health-show" aria-label={t('links.health_show')} value={show} onChange={(e) => setShow(e.target.value as Show)}>
          {(['all', 'broken', 'empty', 'healthy'] as const).map((s) => <option key={s} value={s}>{t(`links.health_show_${s}`)}</option>)}
        </Select>
      </div>
      <ul className="space-y-2 text-sm">
        {rows.map((l) => {
          const key = `${l.register_key}-${l.field_code}`;
          const bad = l.orphan_rows > 0;
          const f = flags.get(key);
          return (
            <li key={key} className="space-y-1 border-t border-line pt-2" data-testid={`link-health-${key}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{nameOf(l.register_key)}</span><code>{l.field_code}</code><span className="text-mute">→ {nameOf(l.target_register)}</span>
                <span className="chip" title={t('links.health_rows', { with: l.with_value, rows: l.rows })}>{l.with_value}/{l.rows}</span>
                {bad ? <span className="chip bg-lateBg text-lateInk" data-testid={`link-health-orphans-${key}`}>{t('links.health_orphans', { n: l.orphan_rows })}</span>
                  : <span className="chip" data-testid={`link-health-ok-${key}`}>{t('links.health_ok')}</span>}
                {l.empty_rows > 0 && <span className="chip" data-testid={`link-health-empty-${key}`}>{t('links.health_empty', { n: l.empty_rows })}</span>}
                {f?.enforce && <span className="chip" data-testid={`link-health-enforce-${key}`}>{t('links.enforce')}</span>}
              </div>
              {(bad || l.empty_rows > 0) && (
                <ul className="flex flex-wrap gap-2">
                  {l.orphans.map((e) => (
                    <li key={e.record_id}><Link className="text-accentText underline" data-testid={`link-health-fix-${e.record_id}`} to={`/registers/${l.register_key}?record=${e.record_id}`}>{t('links.health_fix')} {e.entity_id.slice(0, 8)}</Link></li>
                  ))}
                  {l.empties.map((e) => (
                    <li key={e.record_id}><Link className="text-mute underline" data-testid={`link-health-add-${e.record_id}`} to={`/registers/${l.register_key}?record=${e.record_id}`}>{t('links.health_add')} {e.entity_id.slice(0, 8)}</Link></li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
        {rows.length === 0 && <li className="text-mute" data-testid="link-health-none">{t('links.health_none')}</li>}
      </ul>
      <ReferenceHealth />
      <LinkMappingQueue />
    </div>
  );
}

/** REL-18 (999629/999630): unresolved reference values with exact-code
 *  candidates. Applying one is an explicit admin action with a reason;
 *  reenforce re-runs the orphan-free enforce switch. */
function LinkMappingQueue() {
  const { t } = useTranslation();
  const [queue, setQueue] = useState<Awaited<ReturnType<typeof fetchLinkMappingQueue>> | null>(null);
  const [reason, setReason] = useState('');
  const [out, setOut] = useState('');
  return (
    <section className="space-y-2 border-t border-line pt-3" data-testid="link-mapping-queue">
      <h3 className="font-semibold">{t('links.mapping_queue', { defaultValue: 'Unresolved reference mapping' })}</h3>
      <div className="flex flex-wrap items-end gap-2">
        <button type="button" className="btn" data-testid="link-mapping-load"
          onClick={() => void fetchLinkMappingQueue().then(setQueue)}>
          {t('links.mapping_load', { defaultValue: 'Load queue' })}</button>
        <label className="text-sm">{t('links.mapping_reason', { defaultValue: 'Reason' })}
          <input className="input ms-1" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <button type="button" className="btn" data-testid="link-reenforce"
          onClick={() => void reenforceRegisterLinks().then((r) => setOut(JSON.stringify(r)))}>
          {t('links.reenforce', { defaultValue: 'Re-enforce links' })}</button>
      </div>
      {queue && (
        <ul className="space-y-1 text-sm">
          {queue.map((item, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <span className="mono">{item.register_key}.{item.field_code} = {item.value} ({item.rows})</span>
              {item.candidates.map((c) => (
                <button key={c.entity_id} type="button" className="btn" disabled={reason.trim().length < 3}
                  data-testid={`link-mapping-apply-${c.code}`}
                  onClick={() => void applyLinkMapping({ register: item.register_key, field: item.field_code,
                    value: item.value, target: c.entity_id, reason: reason.trim() })
                    .then((r) => setOut(JSON.stringify(r)))}>
                  {c.code}</button>
              ))}
            </li>
          ))}
          {queue.length === 0 && <li className="text-mute">{t('links.mapping_empty', { defaultValue: 'No unresolved values.' })}</li>}
        </ul>
      )}
      {out && <p className="mono text-xs" data-testid="link-mapping-out">{out}</p>}
    </section>
  );
}

/** LINK-16: remaining reference gaps — unclassified columns (only written
 * exemptions may remain), NOT VALID foreign keys with orphan counts, and
 * the delete rule standing on handover/custody/steering history. */
function ReferenceHealth() {
  const { t } = useTranslation();
  const q = useLinkReferenceHealth();
  if (q.isLoading || q.isError || !q.data) return null;
  const h = q.data;
  return (
    <section className="space-y-2 border-t border-line pt-3" data-testid="reference-health">
      <h3 className="font-semibold">{t('links.reference_title')}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`chip ${h.gaps.length > 0 ? 'bg-lateBg text-lateInk' : ''}`} data-testid="reference-health-gaps">
          {t('links.reference_gaps', { n: h.gaps.length })}</span>
        <span className="chip" data-testid="reference-health-not-valid">
          {t('links.reference_not_valid', { n: h.not_valid.length })}</span>
        <span className="chip" data-testid="reference-health-exempted">
          {t('links.reference_exempted', { n: h.exempted })}</span>
      </div>
      {h.gaps.length > 0 && (
        <ul className="space-y-1">
          {h.gaps.map((g) => (
            <li key={`${g.child_table}.${g.child_column}`} className="mono">
              {g.child_table}.{g.child_column}</li>
          ))}
        </ul>
      )}
      {h.not_valid.length > 0 && (
        <ul className="space-y-1">
          {h.not_valid.map((k) => (
            <li key={k.constraint} className="mono">
              {k.child_table}.{k.child_column} → {k.parent_table} ({k.orphans})</li>
          ))}
        </ul>
      )}
      <ul className="space-y-1">
        {h.delete_rules.map((r) => (
          <li key={`${r.child_table}.${r.child_column}`} className="mono">
            {r.child_table}.{r.child_column} → {r.parent_table}: {r.on_delete}</li>
        ))}
      </ul>
    </section>
  );
}
