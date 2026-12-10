import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSnagTypesAll, useSaveSnagType, type SnagType } from '@/api/qc';
import { EmptyState, QueryFallback } from '@/components/States';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

const FORMATS = ['JPG', 'PNG', 'HEIC', 'WEBM', 'MP4', 'MOV'] as const;
type Form = { code: string; name_en: string; name_ar: string; stream: '' | 'CW' | 'TE'; blocking_rule: 'always' | 'by_severity' | 'never'; blocks_pac: boolean; min_count: string; shot_types: string; formats: string[]; max_size_mb: string; is_active: boolean };
type Dlg = { k: 'add' } | { k: 'edit'; t: SnagType } | null;

const blank: Form = { code: '', name_en: '', name_ar: '', stream: '', blocking_rule: 'by_severity', blocks_pac: true, min_count: '1', shot_types: '', formats: ['JPG', 'PNG'], max_size_mb: '20', is_active: true };
const ofType = (t: SnagType): Form => ({
  code: t.code, name_en: t.name_en, name_ar: t.name_ar ?? '', stream: t.stream ?? '', blocking_rule: (t.blocking_rule as Form['blocking_rule']) ?? 'by_severity',
  blocks_pac: t.blocks_preliminary_acceptance, min_count: String(t.photo_rules.min_count ?? 0), shot_types: (t.photo_rules.shot_types ?? []).join(', '),
  formats: t.photo_rules.formats ?? [], max_size_mb: String(t.photo_rules.max_size_mb ?? 20), is_active: t.is_active,
});

/**
 * Settings > Documents > Snag types (audit 0.15.4104): the snag-type catalogue (Q132, migration 0047) had a full admin API (GET/POST/PATCH /snag-types, the
 * door admin_save_snag_type) but no screen. A type holds the names, the stream, the blocking rule and the photo rules of its snags. Add and edit go through
 * the same API with a reason; a type is hidden (is_active), never deleted. Every rule is checked again in the database.
 */
export function SnagTypes() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useSnagTypesAll();
  const save = useSaveSnagType();
  const [dlg, setDlg] = useState<Dlg>(null);
  const [f, setF] = useState<Form>(blank);
  const [err, setErr] = useState<string | null>(null);
  const ar = i18n.language === 'ar';
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));
  const close = () => { setDlg(null); setErr(null); };
  const shots = f.shot_types.split(',').map((x) => x.trim()).filter((x) => x !== '');
  const minN = Number(f.min_count);
  const sizeN = Number(f.max_size_mb);
  const ok = f.name_en.trim().length >= 2
    && (dlg?.k !== 'add' || /^[A-Z][A-Z0-9_]{1,30}$/.test(f.code))
    && Number.isInteger(minN) && minN >= 0 && minN <= 50
    && f.formats.length >= 1
    && Number.isInteger(sizeN) && sizeN >= 1 && sizeN <= 200
    && shots.every((s) => s.length <= 40);
  const submit = (reason: string) => {
    if (!dlg) return;
    const photo_rules = { min_count: minN, ...(shots.length ? { shot_types: shots } : {}), formats: f.formats as SnagType['photo_rules']['formats'], max_size_mb: sizeN };
    const base = { name_en: f.name_en.trim(), name_ar: f.name_ar.trim() === '' ? null : f.name_ar.trim(), photo_rules, stream: f.stream === '' ? null : f.stream, blocking_rule: f.blocking_rule, blocks_preliminary_acceptance: f.blocks_pac, reason };
    const req = dlg.k === 'add'
      ? save.mutateAsync({ body: { ...base, code: f.code } })
      : save.mutateAsync({ id: dlg.t.id, version: dlg.t.version, body: { ...base, is_active: f.is_active } });
    req.then(() => { toast(t('snagTypes.saved')); close(); }).catch((e) => setErr(errText(e, t)));
  };
  if (q.isError) return null;
  const items = q.data ?? [];
  return (
    <div className="card space-y-3 p-4" data-testid="snag-types">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-bold">{t('snagTypes.title')}</h2>
        <button type="button" className="btn ms-auto" data-testid="st-add" onClick={() => { setF(blank); setDlg({ k: 'add' }); }}>{t('snagTypes.add')}</button>
      </div>
      <p className="text-sm text-mute">{t('snagTypes.note')}</p>
      {!q.data && <QueryFallback queries={[q]} testid="st-loading" />}
      {q.data && items.length === 0 && <EmptyState testid="st-empty" title={t('snagTypes.empty')} hint={t('snagTypes.empty_hint')} />}
      {items.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr>{(['code', 'name', 'stream', 'blocking', 'photos', 'active'] as const).map((h) => <th key={h} className="p-2 text-start text-mute">{t(`snagTypes.${h}`)}</th>)}</tr></thead>
            <tbody>
              {items.map((x) => (
                <tr key={x.id} className="border-t border-line" data-testid={`st-row-${x.code}`}>
                  <td className="p-2"><code>{x.code}</code></td>
                  <td className="p-2">{(ar && x.name_ar) || x.name_en}</td>
                  <td className="p-2">{x.stream ?? t('snagTypes.stream_both')}</td>
                  <td className="p-2">{t(`snagTypes.blocking_${x.blocking_rule ?? 'never'}`)}</td>
                  <td className="p-2 text-mute" data-testid={`st-photos-${x.code}`}>{t('snagTypes.photos_summary', { n: x.photo_rules.min_count ?? 0, shots: (x.photo_rules.shot_types ?? []).length, formats: (x.photo_rules.formats ?? []).join('/'), mb: x.photo_rules.max_size_mb ?? 0 })}</td>
                  <td className="p-2">{x.is_active ? t('snagTypes.active') : t('snagTypes.hidden')}</td>
                  <td className="p-2"><button type="button" className="btn px-2 py-1 text-xs" data-testid={`st-edit-${x.code}`} onClick={() => { setF(ofType(x)); setDlg({ k: 'edit', t: x }); }}>{t('snagTypes.edit')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <FormDialog inline open={dlg !== null} onClose={close} testid="st-dialog" title={dlg?.k === 'add' ? t('snagTypes.add_title') : t('snagTypes.edit_title')} error={err} busy={save.isPending} disabled={!ok}
        onSubmit={(reason) => submit(reason)}>
        {dlg?.k === 'add' && (
          <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('snagTypes.code')}</span>
            <input className="input mono w-48" dir="ltr" data-testid="st-code" value={f.code} onChange={(e) => set({ code: e.target.value.toUpperCase() })} aria-invalid={!/^[A-Z][A-Z0-9_]{0,30}$/.test(f.code)} /></label>
        )}
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('snagTypes.name_en')}</span>
          <input className="input" dir="ltr" data-testid="st-name-en" value={f.name_en} onChange={(e) => set({ name_en: e.target.value })} /></label>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('snagTypes.name_ar')}</span>
          <input className="input" data-testid="st-name-ar" value={f.name_ar} onChange={(e) => set({ name_ar: e.target.value })} /></label>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('snagTypes.stream')}</span>
          <select className="input w-40" data-testid="st-stream" value={f.stream} onChange={(e) => set({ stream: e.target.value as Form['stream'] })}>
            <option value="">{t('snagTypes.stream_both')}</option><option value="CW">CW</option><option value="TE">TE</option>
          </select></label>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('snagTypes.blocking')}</span>
          <select className="input w-56" data-testid="st-blocking" value={f.blocking_rule} onChange={(e) => set({ blocking_rule: e.target.value as Form['blocking_rule'] })}>
            {(['always', 'by_severity', 'never'] as const).map((b) => <option key={b} value={b}>{t(`snagTypes.blocking_${b}`)}</option>)}
          </select></label>
        <label className="flex items-center gap-2"><input type="checkbox" data-testid="st-blocks-pac" checked={f.blocks_pac} onChange={(e) => set({ blocks_pac: e.target.checked })} />{t('snagTypes.blocks_pac')}</label>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('snagTypes.min_count')}</span>
          <input className="input w-24" type="number" min={0} max={50} data-testid="st-min-count" value={f.min_count} onChange={(e) => set({ min_count: e.target.value })} /></label>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('snagTypes.shot_types')}</span>
          <input className="input mono" dir="ltr" data-testid="st-shot-types" value={f.shot_types} onChange={(e) => set({ shot_types: e.target.value })} placeholder="wide, close" /></label>
        <fieldset className="flex flex-wrap items-center gap-3"><legend className="text-xs text-mute">{t('snagTypes.formats')}</legend>
          {FORMATS.map((fmt) => (
            <label key={fmt} className="flex items-center gap-1"><input type="checkbox" data-testid={`st-fmt-${fmt}`} checked={f.formats.includes(fmt)}
              onChange={() => set({ formats: f.formats.includes(fmt) ? f.formats.filter((x) => x !== fmt) : [...f.formats, fmt] })} />{fmt}</label>
          ))}
        </fieldset>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('snagTypes.max_size_mb')}</span>
          <input className="input w-24" type="number" min={1} max={200} data-testid="st-max-size" value={f.max_size_mb} onChange={(e) => set({ max_size_mb: e.target.value })} /></label>
        {dlg?.k === 'edit' && (
          <label className="flex items-center gap-2"><input type="checkbox" data-testid="st-active" checked={f.is_active} onChange={(e) => set({ is_active: e.target.checked })} />{t('snagTypes.active')}</label>
        )}
      </FormDialog>
    </div>
  );
}
