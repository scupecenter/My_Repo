import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';
import { useMethodologySettings, useSaveMethodologySettings, type Methodology, type MethodologyConfig } from '@/api/methodology';

const METHODS: Methodology[] = ['waterfall', 'scrum', 'kanban', 'hybrid'];

/** Settings > PMO > Methodology & Agile (97033): every methodology.*
 * key is edited here with draft, reason, If-Match version and step-up. */
export function MethodologySettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useMethodologySettings();
  const save = useSaveMethodologySettings();
  const [draft, setDraft] = useState<MethodologyConfig | null>(null);
  const [open, setOpen] = useState(false);
  useUnsavedGuard({ scope: 'inline', dirty: draft !== null, label: t('methodology.title') });
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="methodology-settings-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="methodology-settings-loading" />;
  const v = draft ?? q.data;
  const set = (patch: Partial<MethodologyConfig>) => setDraft({ ...v, ...patch });
  const num = (label: string, testid: string, value: number, onChange: (n: number) => void, min = 0, max = 10000) => (
    <label className="block max-w-xs text-sm">{label}
      <input type="number" min={min} max={max} className="input mt-1 w-full" data-testid={testid}
        value={value} onChange={(e) => onChange(Number(e.target.value))} /></label>
  );
  const check = (label: string, testid: string, checked: boolean, onChange: (b: boolean) => void) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={testid} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}</label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="page-methodology-settings">
      <div>
        <h2 className="font-bold">{t('methodology.title')}</h2>
        <p className="text-sm text-mute">{t('methodology.note')}</p>
      </div>
      <label className="block max-w-sm text-sm">{t('methodology.default_methodology')}
        <Select className="input mt-1 w-full" data-testid="methodology-default" value={v.default_methodology}
          onChange={(e) => set({ default_methodology: e.target.value as Methodology })}>
          {METHODS.map((m) => <option key={m} value={m}>{t(`methodology.${m}`)}</option>)}
        </Select></label>
      {check(t('methodology.hide_irrelevant_tabs'), 'methodology-hide-tabs', v.hide_irrelevant_tabs,
        (b) => set({ hide_irrelevant_tabs: b }))}
      {check(t('methodology.allow_switch_after_start'), 'methodology-allow-switch', v.allow_switch_after_start,
        (b) => set({ allow_switch_after_start: b }))}
      <fieldset className="space-y-2 rounded border border-line p-3">
        <legend className="px-1 font-semibold">{t('methodology.scrum')}</legend>
        {num(t('methodology.sprint_length_days'), 'methodology-sprint-days', v.scrum.sprint_length_days,
          (n) => set({ scrum: { ...v.scrum, sprint_length_days: n } }), 1, 60)}
        {check(t('methodology.require_product_owner'), 'methodology-require-po', v.scrum.require_product_owner,
          (b) => set({ scrum: { ...v.scrum, require_product_owner: b } }))}
        {check(t('methodology.require_scrum_master'), 'methodology-require-sm', v.scrum.require_scrum_master,
          (b) => set({ scrum: { ...v.scrum, require_scrum_master: b } }))}
      </fieldset>
      <fieldset className="space-y-2 rounded border border-line p-3">
        <legend className="px-1 font-semibold">{t('methodology.kanban')}</legend>
        <label className="block max-w-sm text-sm">{t('methodology.wip_mode')}
          <Select className="input mt-1 w-full" data-testid="methodology-wip-mode" value={v.kanban.wip_mode}
            onChange={(e) => set({ kanban: { ...v.kanban, wip_mode: e.target.value as 'warn' | 'block' } })}>
            <option value="warn">{t('methodology.wip_warn')}</option>
            <option value="block">{t('methodology.wip_block')}</option>
          </Select></label>
        {(['ready', 'in_progress', 'review'] as const).map((col) => (
          <span key={col}>{num(`${t('methodology.wip_limit')} — ${t(`methodology.column_${col}`)}`,
            `methodology-wip-${col}`, v.kanban.wip_limits[col],
            (n) => set({ kanban: { ...v.kanban, wip_limits: { ...v.kanban.wip_limits, [col]: n } } }))}</span>
        ))}
        <p className="text-sm text-mute">{t('methodology.swimlanes')}: {v.kanban.swimlanes.join(', ')} ·{' '}
          {t('methodology.service_classes')}: {v.kanban.service_classes.join(', ')}</p>
      </fieldset>
      <fieldset className="space-y-2 rounded border border-line p-3">
        <legend className="px-1 font-semibold">{t('methodology.hybrid')}</legend>
        {check(t('methodology.stage_gates_enabled'), 'methodology-hybrid-gates', v.hybrid.stage_gates_enabled,
          (b) => set({ hybrid: { ...v.hybrid, stage_gates_enabled: b } }))}
        {num(t('methodology.fix_flex_tolerance'), 'methodology-hybrid-tolerance',
          v.hybrid.fix_flex_tolerance_percent,
          (n) => set({ hybrid: { ...v.hybrid, fix_flex_tolerance_percent: n } }), 0, 100)}
      </fieldset>
      {check(t('methodology.ai_suggestions'), 'methodology-ai-enabled', v.ai.suggestions_enabled,
        (b) => set({ ai: { ...v.ai, suggestions_enabled: b } }))}
      <p className="text-sm text-mute">{t('methodology.ai_note')}</p>
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="methodology-settings-save" disabled={!draft} onClick={() => setOpen(true)}>{t('common.save')}</button>
        <button type="button" className="btn" data-testid="methodology-settings-discard" disabled={!draft} onClick={() => setDraft(null)}>{t('common.cancel')}</button>
      </div>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="methodology-settings-dialog" title={t('methodology.title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: q.data.version, reason, body: v },
            { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
