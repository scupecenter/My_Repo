import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApprovalDecisions, useApprovalEngine, useSetApprovalEngine, type ApprovalStageDef } from '@/api/approvalEngine';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = { enabled: boolean; stages: ApprovalStageDef[] };

/**
 * Settings > Workflow > Approval levels, second card (ENG-23): the shared approval engine switch (OFF by default), the named stages of each approval area
 * (optionally per register) and the record of decisions. It changes no rule and decides nobody's right to approve.
 */
export function ApprovalEngineSettingsCard() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const toast = useToast();
  const q = useApprovalEngine(), set = useSetApprovalEngine();
  const [area, setArea] = useState('');
  const rec = useApprovalDecisions(area, '');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="ae-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, stages: cur.stages };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const name = (key: string) => { const a = cur.areas.find((x) => x.key === key); return a ? (ar && a.name_ar ? a.name_ar : a.name_en) : key; };
  const setStage = (i: number, p: Partial<ApprovalStageDef>) => patch({ stages: v.stages.map((s, k) => (k === i ? { ...s, ...p } : s)) });
  const dup = new Set(v.stages.map((s) => `${s.area}|${s.register_key ?? ''}|${s.seq}`)).size !== v.stages.length;
  const bad = dup || v.stages.some((s) => s.name_en.trim() === '' || s.seq < 1 || s.seq > 9 || !Number.isInteger(s.seq));
  const addStage = () => {
    const first = cur.areas.find((a) => a.kind !== 'bypass')!.key;
    patch({ stages: [...v.stages, { area: first, register_key: null, seq: 1, name_en: '', name_ar: '', rule: 'any_one', is_active: true }] });
  };
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-approval-engine">
      <div><h2 className="font-bold">{t('approvalEngine.title')}</h2><p className="text-sm text-mute">{t('approvalEngine.note')}</p></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="ae-enabled" checked={v.enabled} disabled={ro} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('approvalEngine.enabled')}</span><span className="block text-xs text-mute">{t('approvalEngine.enabled_note')}</span></span></label>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('approvalEngine.stages')}</h3>
        <p className="text-xs text-mute">{t('approvalEngine.stages_note')}</p>
        {v.stages.length === 0 && <p className="text-sm text-mute" data-testid="ae-no-stages">{t('approvalEngine.no_stages')}</p>}
        {v.stages.map((s, i) => (
          <div key={i} className="grid gap-2 sm:grid-cols-6" data-testid={`ae-stage-${i}`}>
            <select className="input" aria-label={t('approvalEngine.area')} value={s.area} disabled={ro} onChange={(e) => setStage(i, { area: e.target.value })}>
              {cur.areas.filter((a) => a.kind !== 'bypass').map((a) => <option key={a.key} value={a.key}>{name(a.key)}</option>)}
            </select>
            <input className="input" aria-label={t('approvalEngine.register')} placeholder={t('approvalEngine.register_ph')} value={s.register_key ?? ''} disabled={ro}
              onChange={(e) => setStage(i, { register_key: e.target.value.trim() === '' ? null : e.target.value.trim() })} />
            <input type="number" min={1} max={9} className="input" aria-label={t('approvalEngine.seq')} value={s.seq} disabled={ro} onChange={(e) => setStage(i, { seq: Number(e.target.value) })} />
            <input className="input" aria-label={t('approvalEngine.name_en')} placeholder={t('approvalEngine.name_en')} value={s.name_en} disabled={ro} onChange={(e) => setStage(i, { name_en: e.target.value })} />
            <input className="input" dir="rtl" aria-label={t('approvalEngine.name_ar')} placeholder={t('approvalEngine.name_ar')} value={s.name_ar} disabled={ro} onChange={(e) => setStage(i, { name_ar: e.target.value })} />
            <div className="flex items-center gap-2">
              <select className="input" aria-label={t('approvalEngine.rule')} value={s.rule} disabled={ro} onChange={(e) => setStage(i, { rule: e.target.value as ApprovalStageDef['rule'] })}>
                <option value="any_one">{t('approvalEngine.any_one')}</option><option value="all_members">{t('approvalEngine.all_members')}</option>
              </select>
              {!ro && <button className="btn" type="button" aria-label={t('approvalEngine.remove')} onClick={() => patch({ stages: v.stages.filter((_, k) => k !== i) })}>×</button>}
            </div>
          </div>
        ))}
        {!ro && <button className="btn" type="button" data-testid="ae-add" onClick={addStage}>{t('approvalEngine.add_stage')}</button>}
        {dup && <p role="alert" className="text-sm text-bad" data-testid="ae-dup">{t('approvalEngine.dup')}</p>}
      </div>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty && !bad} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />}
      {ro ? <p className="text-sm text-mute" data-testid="ae-readonly">{t('approvalEngine.readonly')}</p>
        : <button className="btn btn-accent" data-testid="ae-save" disabled={!dirty || bad} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ae-dialog" title={t('approvalEngine.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('approvalEngine.confirm')}</p>
        </FormDialog>
      )}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{t('approvalEngine.record')}</h3>
          <select className="input" aria-label={t('approvalEngine.area')} data-testid="ae-filter" value={area} onChange={(e) => setArea(e.target.value)}>
            <option value="">{t('approvalEngine.all_areas')}</option>
            {cur.areas.map((a) => <option key={a.key} value={a.key}>{name(a.key)}</option>)}
          </select>
        </div>
        {!rec.data ? <QueryFallback queries={[rec]} testid="ae-rec-loading" /> : rec.data.items.length === 0 ? <p className="text-sm text-mute" data-testid="ae-rec-empty">{t('approvalEngine.record_empty')}</p> : (
          <div className="overflow-x-auto"><table className="w-full text-start text-sm" data-testid="ae-rec">
            <thead><tr><th className="p-2">{t('approvalEngine.when')}</th><th className="p-2">{t('approvalEngine.area')}</th><th className="p-2">{t('approvalEngine.decision')}</th><th className="p-2">{t('approvalEngine.by')}</th></tr></thead>
            <tbody>{rec.data.items.map((r) => (
              <tr key={r.id} className="border-t border-line">
                <td className="p-2">{new Date(r.decided_at).toLocaleString(ar ? 'ar' : 'en')}</td>
                <td className="p-2">{name(r.area)}{r.stage ? ` · ${String((ar && (r.stage as { name_ar?: string }).name_ar) || (r.stage as { name_en?: string }).name_en)}` : r.stage_seq ? ` · ${r.stage_seq}` : ''}</td>
                <td className="p-2">{r.decision}{r.is_bypass ? ` (${t('approvalEngine.bypass')})` : ''}{r.note ? `: ${r.note}` : ''}</td>
                <td className="p-2">{(r.actor as { display_name?: string } | null)?.display_name ?? ''}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>
    </section>
  );
}
