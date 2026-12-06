import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useCustomFactors, useSetCustomFactors, type CustomFactor } from '@/api/companyScore';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { StandardTable, type StdCol } from '@/components/StandardTable';

const blank = (measure: string): CustomFactor => ({ code: '', label_en: '', label_ar: '', measure, good: 0, bad: 100, weight: 5, party_types: [], enabled: true });
const CODE = /^[a-z][a-z0-9_]{1,30}$/;

/** Settings, Contractors: custom score factors (K8). Each reads one measure of a closed list from existing records; nothing is typed per company. */
export function CustomFactorsSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useCustomFactors(), set = useSetCustomFactors();
  const [list, setList] = useState<CustomFactor[] | null>(null);
  const [edit, setEdit] = useState<{ i: number | null; f: CustomFactor; types: string } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-custom-factors"><QueryFallback queries={[q]} testid="cfactor-loading" /></section>;
  const cur = list ?? q.data.factors;
  const ro = !q.data.can_edit;
  const total = cur.filter((f) => f.enabled).reduce((a, f) => a + f.weight, 0);
  const over = total > 50;
  const formBad = !edit || !CODE.test(edit.f.code) || !edit.f.label_en.trim() || !edit.f.label_ar.trim() || edit.f.good === edit.f.bad || !Number.isInteger(edit.f.weight) || edit.f.weight < 1 || edit.f.weight > 50
    || (edit.i === null && cur.some((x) => x.code === edit.f.code));
  const apply = () => {
    if (!edit) return;
    const f = { ...edit.f, party_types: edit.types.split(',').map((x) => x.trim()).filter(Boolean) };
    setList(edit.i === null ? [...cur, f] : cur.map((x, i) => (i === edit.i ? f : x)));
    setEdit(null);
  };
  const cols: StdCol<CustomFactor>[] = [
    { id: 'factor', label: t('companyScore.factor'), w: 260, pinned: true, multi: true, cell: (f) => <>{f.label_en} / {f.label_ar}{!f.enabled && <span className="chip ms-1 bg-card2">{t('companyScore.custom_off')}</span>}</>, text: (f) => `${f.label_en} / ${f.label_ar}` },
    { id: 'measure', label: t('companyScore.custom_measure'), w: 240, cell: (f) => `${t(`companyScore.m_${f.measure}`)} (${f.bad} → ${f.good})`, text: (f) => `${t(`companyScore.m_${f.measure}`)} (${f.bad} → ${f.good})` },
    { id: 'weight', label: t('companyScore.weight'), w: 90, cell: (f) => f.weight, text: (f) => String(f.weight) },
    { id: 'actions', label: '', w: 260, action: true, cell: (f) => { const i = cur.indexOf(f); return !ro ? (
      <span className="flex gap-1">
        <button className="btn" data-testid={`cfactor-edit-${f.code}`} onClick={() => setEdit({ i, f, types: f.party_types.join(', ') })}>{t('common.edit')}</button>
        <button className="btn" data-testid={`cfactor-toggle-${f.code}`} onClick={() => setList(cur.map((x, j) => (j === i ? { ...x, enabled: !x.enabled } : x)))}>{f.enabled ? t('companyScore.custom_switch_off') : t('companyScore.custom_switch_on')}</button>
      </span>) : null; }, text: () => '' },
  ];
  return (
    <section className="card space-y-3 p-4" data-testid="page-custom-factors">
      <UnsavedGuard scope="settings" dirty={!!list && !over} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: q.data.version, factors: cur, reason }, { onSuccess: () => { setList(null); res(true); }, onError: () => res(false) }))} />
      <h2 className="font-bold">{t('companyScore.custom_title')}</h2>
      <p className="text-sm text-mute">{t('companyScore.custom_note')}</p>
      {!cur.length && <p className="text-sm" data-testid="cfactor-none">{t('companyScore.custom_none')}</p>}
      {!!cur.length && (
        <StandardTable<CustomFactor> screen="custom-factors" testid="cfactor-table" cols={cols} rows={cur} rowId={(f) => f.code} rowTestId={(f) => `cfactor-${f.code}`} exportName="custom-factors" noun="items" />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
          <thead className="text-mute"><tr><th className="p-2 text-start">{t('companyScore.factor')}</th><th className="p-2 text-start">{t('companyScore.custom_measure')}</th><th className="p-2 text-start">{t('companyScore.weight')}</th><th className="p-2" /></tr></thead>
          <tbody>
            {cur.map((f, i) => (
              <tr key={f.code} className="border-t border-line" data-testid={`cfactor-${f.code}`}>
                <td className="p-2">{f.label_en} / {f.label_ar}{!f.enabled && <span className="chip ms-1 bg-card2">{t('companyScore.custom_off')}</span>}</td>
                <td className="p-2">{t(`companyScore.m_${f.measure}`)} ({f.bad} → {f.good})</td>
                <td className="p-2">{f.weight}</td>
                <td className="p-2">{!ro && (
                  <span className="flex gap-1">
                    <button className="btn" data-testid={`cfactor-edit-${f.code}`} onClick={() => setEdit({ i, f, types: f.party_types.join(', ') })}>{t('common.edit')}</button>
                    <button className="btn" data-testid={`cfactor-toggle-${f.code}`} onClick={() => setList(cur.map((x, j) => (j === i ? { ...x, enabled: !x.enabled } : x)))}>{f.enabled ? t('companyScore.custom_switch_off') : t('companyScore.custom_switch_on')}</button>
                  </span>)}</td>
              </tr>
            ))}
          </tbody>
          </table>
        </div>
      )}
      <p className={over ? 'text-sm text-lateInk' : 'text-sm text-mute'} role={over ? 'alert' : undefined} data-testid="cfactor-sum">{t('companyScore.custom_sum', { n: total })}</p>
      {!ro && (
        <div className="flex gap-2">
          <button className="btn" data-testid="cfactor-add" disabled={cur.length >= 20} onClick={() => setEdit({ i: null, f: blank(q.data.measures[0]!), types: '' })}>{t('companyScore.custom_add')}</button>
          <button className="btn btn-accent" data-testid="cfactor-save" disabled={!list || over} onClick={() => setOpen(true)}>{t('common.save')}</button>
        </div>
      )}
      {edit && (
        <FormDialog open onClose={() => setEdit(null)} testid="cfactor-form" title={t('companyScore.custom_title')} withReason={false} disabled={formBad} onSubmit={apply}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-semibold">{t('companyScore.custom_code')}
              <input className="input mt-1 font-normal" data-testid="cfactor-code" disabled={edit.i !== null} value={edit.f.code} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, code: e.target.value } })} /></label>
            <label className="text-sm font-semibold">{t('companyScore.weight')}
              <input type="number" min={1} max={50} className="input mt-1 font-normal" data-testid="cfactor-weight" value={edit.f.weight} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, weight: Number(e.target.value) } })} /></label>
            <label className="text-sm font-semibold">{t('companyScore.custom_label_en')}
              <input className="input mt-1 font-normal" data-testid="cfactor-en" value={edit.f.label_en} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, label_en: e.target.value } })} /></label>
            <label className="text-sm font-semibold">{t('companyScore.custom_label_ar')}
              <input className="input mt-1 font-normal" dir="rtl" data-testid="cfactor-ar" value={edit.f.label_ar} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, label_ar: e.target.value } })} /></label>
            <label className="text-sm font-semibold sm:col-span-2">{t('companyScore.custom_measure')}
              <select className="input mt-1 font-normal" data-testid="cfactor-measure" value={edit.f.measure} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, measure: e.target.value } })}>
                {q.data.measures.map((m) => <option key={m} value={m}>{t(`companyScore.m_${m}`)}</option>)}
              </select></label>
            <label className="text-sm font-semibold">{t('companyScore.custom_good')}
              <input type="number" className="input mt-1 font-normal" data-testid="cfactor-good" value={edit.f.good} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, good: Number(e.target.value) } })} /></label>
            <label className="text-sm font-semibold">{t('companyScore.custom_bad')}
              <input type="number" className="input mt-1 font-normal" data-testid="cfactor-bad" value={edit.f.bad} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, bad: Number(e.target.value) } })} /></label>
            <label className="text-sm font-semibold sm:col-span-2">{t('companyScore.custom_types')}
              <input className="input mt-1 font-normal" data-testid="cfactor-types" value={edit.types} onChange={(e) => setEdit({ ...edit, types: e.target.value })} /></label>
          </div>
        </FormDialog>
      )}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="cfactor-dialog" title={t('companyScore.custom_title')} busy={set.isPending}
          error={set.isError ? errText(set.error instanceof ApiError ? set.error : null, t) : null}
          onSubmit={(reason) => set.mutate({ version: q.data.version, factors: cur, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setList(null); } })} />
      )}
    </section>
  );
}
