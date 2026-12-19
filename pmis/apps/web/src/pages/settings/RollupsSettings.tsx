import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRollups, useSaveRollup, type RollupDef } from '@/api/rollups';
import { FormDialog, errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const AGGS = ['count', 'sum', 'min', 'max', 'latest', 'percent_done'] as const;
const STATES = ['entry', 'in_review', 'in_approval', 'approved'] as const;
type Draft = { code: string; version?: number; en: string; ar: string; link: string; agg: (typeof AGGS)[number]; field: string; states: string[]; active: boolean; order: string };
const blank: Draft = { code: '', en: '', ar: '', link: '', agg: 'count', field: '', states: ['approved'], active: true, order: '0' };

/**
 * Settings > Registers > Roll-ups (LH-7, contract 0.15.1192): a value a record carries about the records that link to it (count, sum, smallest, largest, latest,
 * percent done), stored and refreshed when a linked record changes. The host register follows from the declared link. System Admin or an all-regions delegate
 * of admin.settings; a reason; audited by the server.
 */
export function RollupsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useRollups();
  const save = useSaveRollup();
  const [d, setD] = useState<Draft | null>(null);
  if (!q.data) return <section className="card p-4" data-testid="rollups"><QueryFallback queries={[q]} testid="rollups-loading" /></section>;
  const links = q.data.links;
  const edit = (r: RollupDef) => { setD({ code: r.code, version: r.version, en: r.name_en, ar: r.name_ar ?? '', link: `${r.source_register}.${r.link_field}`, agg: r.agg, field: r.value_field ?? '', states: r.include_states, active: r.is_active, order: String(r.sort_order) }); save.reset(); };
  const needsField = d ? d.agg !== 'count' && d.agg !== 'percent_done' : false;
  const n = Number(d?.order ?? 0);
  const valid = !!d && /^[a-z][a-z0-9_]{1,40}$/.test(d.code) && d.en.trim().length >= 2 && d.link !== '' && d.states.length > 0 && (!needsField || /^[a-z][a-z0-9_]{0,40}$/.test(d.field)) && Number.isInteger(n) && n >= 0 && n <= 99999;
  return (
    <section className="space-y-3" data-testid="rollups">
      <div className="flex items-start justify-between gap-3">
        <div><h2 className="font-bold">{t('settings.ru_title')}</h2><p className="text-sm text-mute">{t('settings.ru_note')}</p></div>
        <button type="button" className="btn" data-testid="ru-new" onClick={() => { setD(blank); save.reset(); }}>{t('settings.ru_new')}</button>
      </div>
      <table className="w-full text-sm">
        <thead><tr className="text-start text-mute"><th className="px-2 py-1 text-start">{t('settings.ru_name')}</th><th className="px-2 py-1 text-start">{t('settings.ru_host')}</th><th className="px-2 py-1 text-start">{t('settings.ru_from')}</th><th className="px-2 py-1 text-start">{t('settings.ru_agg')}</th><th className="px-2 py-1 text-start">{t('settings.ru_values')}</th><th className="px-2 py-1 text-start">{t('settings.lt_state')}</th><th /></tr></thead>
        <tbody>
          {q.data.items.map((r) => (
            <tr key={r.code} className="border-t border-line" data-testid={`ru-row-${r.code}`}>
              <td className="px-2 py-1">{(i18n.language === 'ar' && r.name_ar) || r.name_en}<div className="mono text-xs text-mute">{r.code}</div></td>
              <td className="mono px-2 py-1">{r.host_register}</td>
              <td className="mono px-2 py-1">{r.source_register}.{r.link_field}</td>
              <td className="px-2 py-1">{t(`settings.ru_agg_${r.agg}`)}{r.value_field ? ` (${r.value_field})` : ''}</td>
              <td className="px-2 py-1">{r.value_count}{(r.queued ?? 0) > 0 ? ` (+${r.queued})` : ''}</td>
              <td className="px-2 py-1">{r.is_active ? t('settings.lt_active') : t('settings.lt_hidden')}</td>
              <td className="px-2 py-1 text-end"><button type="button" className="btn" data-testid={`ru-edit-${r.code}`} onClick={() => edit(r)}>{t('common.edit')}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {d && (
        <FormDialog open onClose={() => setD(null)} title={d.version ? t('settings.ru_edit', { code: d.code }) : t('settings.ru_new')} testid="ru-dialog" busy={save.isPending} disabled={!valid}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => {
            const [source_register, link_field] = d.link.split('.');
            save.mutate({ code: d.code, version: d.version, reason, name_en: d.en.trim(), name_ar: d.ar.trim() || null, source_register: source_register ?? '', link_field: link_field ?? '', agg: d.agg,
              value_field: needsField ? d.field : null, include_states: d.states as never, is_active: d.active, sort_order: n }, { onSuccess: () => { setD(null); toast(t('settings.ru_saved')); } });
          }}>
          <label className="block text-sm font-semibold">{t('settings.ru_code')}<input className="input mt-1 w-full" data-testid="ru-code" disabled={!!d.version} value={d.code} onChange={(e) => setD({ ...d, code: e.target.value })} /></label>
          <label className="mt-2 block text-sm font-semibold">{t('settings.lt_name_en')}<input className="input mt-1 w-full" data-testid="ru-name-en" value={d.en} onChange={(e) => setD({ ...d, en: e.target.value })} /></label>
          <label className="mt-2 block text-sm font-semibold">{t('settings.lt_name_ar')}<input className="input mt-1 w-full" dir="rtl" data-testid="ru-name-ar" value={d.ar} onChange={(e) => setD({ ...d, ar: e.target.value })} /></label>
          <label className="mt-2 block text-sm font-semibold">{t('settings.ru_link')}
            <select className="input mt-1 w-full" data-testid="ru-link" value={d.link} onChange={(e) => setD({ ...d, link: e.target.value })}>
              <option value="">{t('registers.choose')}</option>
              {links.map((k) => <option key={`${k.source_register}.${k.link_field}`} value={`${k.source_register}.${k.link_field}`}>{k.source_register}.{k.link_field} → {k.host_register}</option>)}
            </select>
          </label>
          <label className="mt-2 block text-sm font-semibold">{t('settings.ru_agg')}
            <select className="input mt-1 w-full" data-testid="ru-agg" value={d.agg} onChange={(e) => setD({ ...d, agg: e.target.value as Draft['agg'] })}>
              {AGGS.map((a) => <option key={a} value={a}>{t(`settings.ru_agg_${a}`)}</option>)}
            </select>
          </label>
          {needsField && <label className="mt-2 block text-sm font-semibold">{t('settings.ru_field')}<input className="input mt-1 w-full" data-testid="ru-field" value={d.field} onChange={(e) => setD({ ...d, field: e.target.value })} /></label>}
          <fieldset className="mt-2 text-sm"><legend className="font-semibold">{t('settings.ru_states')}</legend>
            {STATES.map((s) => (
              <label key={s} className="me-3 inline-flex items-center gap-1"><input type="checkbox" data-testid={`ru-state-${s}`} checked={d.states.includes(s)}
                onChange={(e) => setD({ ...d, states: e.target.checked ? [...d.states, s] : d.states.filter((x) => x !== s) })} />{t(`settings.ru_state_${s}`)}</label>
            ))}
          </fieldset>
          <label className="mt-2 block text-sm font-semibold">{t('settings.lt_order')}<input type="number" min={0} max={99999} className="input mt-1 w-32" data-testid="ru-order" value={d.order} onChange={(e) => setD({ ...d, order: e.target.value })} /></label>
          <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" data-testid="ru-active" checked={d.active} onChange={(e) => setD({ ...d, active: e.target.checked })} />{t('settings.lt_active')}</label>
        </FormDialog>
      )}
    </section>
  );
}
