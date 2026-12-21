import { useQueries } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { api } from '@/api/client';
import { useExpiryRadar } from '@/api/expiryRadar';
import { useRegisterDefs } from '@/api/registers';
import type { Page, RegisterRecord } from '@/api/types';
import { SavedViews } from '@/components/SavedViews';
import { QueryError } from '@/components/States';
import { StandardTable, type StdCol } from '@/components/StandardTable';

const LIMIT = 200;
type Row = { id: string; reg: string; regName: string; field: string; fieldName: string; label: string; date: string; days: number; lead: number };
type Fv = { status: string; register: string };
const EMPTY: Fv = { status: 'due', register: '' };

/** Whole days from today (project time zone) to a `YYYY-MM-DD` date. */
export const daysUntil = (iso: string, now = new Date()): number => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tripoli' }).format(now);
  return Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
};

/**
 * Settings > Alerts > Expiry: the records behind the radar (REN-1 item 4 and the export). It reads each enabled source through the ordinary
 * register list (`GET /registers/{key}/records`), so every view grant and region rule of that list applies and nothing is widened.
 * Saved views are personal (screen `expiry-list`, no module); the table's CSV button exports the rows on screen.
 */
export function ExpiryList() {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const ar = i18n.language === 'ar';
  const radar = useExpiryRadar();
  const defs = useRegisterDefs();
  const [fv, setFv] = useState<Fv>(EMPTY);
  const regs = (radar.data?.registers ?? []).filter((r) => r.enabled !== false);
  const known = new Set((defs.data ?? []).map((d) => String(d.register_key)));
  const listed = regs.filter((r) => known.has(r.register_key));
  const skipped = regs.filter((r) => defs.data && !known.has(r.register_key)).map((r) => r.register_key);
  const results = useQueries({
    queries: listed.map((r) => ({
      queryKey: ['expiry-list', r.register_key],
      queryFn: () => api.get<Page<RegisterRecord>>(`/registers/${r.register_key}/records`, { query: { state: 'approved', limit: LIMIT } }),
    })),
  });
  const nameOf = (k: string) => { const c = radar.data?.candidates.find((x) => x.register_key === k); const r = regs.find((x) => x.register_key === k); return (ar && (r?.name_ar ?? c?.name_ar)) || r?.name_en || c?.name_en || k; };
  const fieldName = (k: string, code: string) => { const x = radar.data?.candidates.find((c) => c.register_key === k)?.fields.find((y) => y.code === code); return (ar && x?.label_ar) || x?.label_en || code; };
  const all: Row[] = [];
  let truncated = 0;
  listed.forEach((r, i) => {
    const page = results[i]?.data;
    if (!page) return;
    if (page.page.next_cursor) truncated += 1;
    const lead = Math.max(0, ...r.lead_days);
    for (const rec of page.items) {
      if (rec.is_current === false) continue;
      const d = rec.data[r.field];
      if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(d)) continue;
      const label = String(rec.data.name ?? rec.data.title ?? rec.data.item_name ?? rec.site_code ?? rec.id.slice(0, 8));
      all.push({ id: `${rec.id}:${r.field}`, reg: r.register_key, regName: nameOf(r.register_key), field: r.field, fieldName: fieldName(r.register_key, r.field), label, date: d.slice(0, 10), days: daysUntil(d.slice(0, 10)), lead });
    }
  });
  const rows = all
    .filter((x) => (fv.register === '' || x.reg === fv.register) && (fv.status === 'all' || (fv.status === 'overdue' ? x.days < 0 : x.days <= x.lead)))
    .sort((a, b) => a.days - b.days);
  const cols: StdCol<Row>[] = [
    { id: 'register', label: t('radar.list_register'), w: 160, cell: (r) => r.regName, text: (r) => r.regName },
    { id: 'record', label: t('radar.list_record'), w: 200, cell: (r) => r.label, text: (r) => r.label },
    { id: 'field', label: t('radar.list_field'), w: 160, cell: (r) => r.fieldName, text: (r) => r.fieldName },
    { id: 'date', label: t('radar.list_date'), w: 120, cell: (r) => r.date, text: (r) => r.date },
    { id: 'days', label: t('radar.list_days'), w: 140, cell: (r) => (r.days < 0 ? t('radar.list_overdue', { n: -r.days }) : t('radar.list_in', { n: r.days })), text: (r) => String(r.days) },
  ];
  const loading = radar.isLoading || defs.isLoading || results.some((x) => x.isLoading);
  const failed = [radar, defs, ...results].find((x) => x.isError);
  if (failed) return (
    <section className="space-y-2" data-testid="radar-list">
      <h3 className="text-base font-semibold">{t('radar.list_title')}</h3>
      <QueryError error={failed.error} onRetry={() => { void radar.refetch(); void defs.refetch(); results.forEach((x) => { if (x.isError) void x.refetch(); }); }} testid="radar-list-error" />
    </section>
  );
  return (
    <section className="space-y-2" data-testid="radar-list">
      <h3 className="text-base font-semibold">{t('radar.list_title')}</h3>
      <p className="text-sm text-mute">{t('radar.list_hint')}</p>
      <StandardTable<Row> screen="expiry-list" testid="radar-list-table" caption={t('radar.list_title')} sort={{ id: 'days', dir: 'asc' }} cols={cols} rows={rows} rowId={(r) => r.id} rowTestId={(r) => `radar-list-${r.reg}-${r.id.slice(0, 8)}`}
        loading={loading} empty={t('radar.list_empty')} exportName="expiry-list" noun="items"
        onOpen={(r) => nav(`/registers/${r.reg}/records/${r.id.split(':')[0]}`)}
        views={<SavedViews<Record<string, unknown>> screen="expiry-list" value={{ ...fv }} empty={{ ...EMPTY }} onApply={(v) => setFv({ status: String(v.status ?? 'due'), register: String(v.register ?? '') })} />}
        extra={<>
          <select className="input w-auto" data-testid="radar-list-status" aria-label={t('radar.list_status')} value={fv.status} onChange={(e) => setFv({ ...fv, status: e.target.value })}>
            <option value="due">{t('radar.list_s_due')}</option><option value="overdue">{t('radar.list_s_overdue')}</option><option value="all">{t('radar.list_s_all')}</option>
          </select>
          <select className="input w-auto" data-testid="radar-list-register" aria-label={t('radar.list_register')} value={fv.register} onChange={(e) => setFv({ ...fv, register: e.target.value })}>
            <option value="">{t('radar.list_all_registers')}</option>
            {listed.map((r) => <option key={r.register_key} value={r.register_key}>{nameOf(r.register_key)}</option>)}
          </select>
        </>} />
      {truncated > 0 && <p className="text-xs text-mute" data-testid="radar-list-trunc">{t('radar.list_trunc', { n: LIMIT })}</p>}
      {skipped.length > 0 && <p className="text-xs text-mute" data-testid="radar-list-skipped">{t('radar.list_skipped', { names: skipped.map(nameOf).join(', ') })}</p>}
    </section>
  );
}
