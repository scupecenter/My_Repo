import { CalendarRange } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAgileHybridSettings, useAgileSettings, useSetAgileHybridSettings, useSetAgileSettings } from '@/api/agile';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = { enabled: boolean; default_length_days: number; max_length_days: number; allow_scope_change_after_start: boolean; velocity_window: number };

/**
 * Settings > Workflow > Sprints (FT-28/29/30; migration 4285, contract 0.15.4285). On by default. Whether sprints can be planned, the default and the longest
 * length, whether items can join an active sprint, and how many completed sprints velocity covers. A System Admin saves with a reason and a step-up (audited).
 */

/** Hybrid delivery modes (9926): waterfall, agile or hybrid per portfolio, programme, project or team. Off by default. */
function HybridSettingsCard() {
  const { t } = useTranslation();
  const q = useAgileHybridSettings();
  const save = useSetAgileHybridSettings();
  if (!q.data) return null;
  const st = q.data.settings;
  const modes = ['waterfall', 'agile', 'hybrid'] as const;
  const cadences = ['weekly', 'biweekly', 'monthly', 'quarterly'] as const;
  return (
    <form
      className="card space-y-4 p-4"
      data-testid="agile-hybrid-settings"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const v: Record<string, string> = {};
        for (const [k, val] of fd.entries()) v[k] = String(val);
        let mapping: { gate_code: string; sprint_cadence: string }[] = [];
        try { mapping = JSON.parse(v.hybrid_gate_sprint_mapping || '[]') as typeof mapping; } catch { mapping = st.hybrid_gate_sprint_mapping; }
        save.mutate({
          settings: {
            enabled: 'enabled' in v,
            default_mode: v.default_mode || 'hybrid',
            modes: modes.filter((m) => `mode_${m}` in v),
            cadences: cadences.filter((c) => `cadence_${c}` in v),
            require_gate_review: 'require_gate_review' in v,
            allow_mode_change: 'allow_mode_change' in v,
            hybrid_gate_sprint_mapping: mapping,
          },
          reason: v.reason,
          version: q.data.version,
        });
      }}
    >
      <div>
        <h2 className="font-bold">{t('agileSettings.hybrid_title')}</h2>
        <p className="text-sm text-mute">{t('agileSettings.hybrid_note')}</p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="enabled" className="mt-1" defaultChecked={st.enabled} data-testid="agile-hybrid-enabled" />
        <span className="font-semibold">{t('agileSettings.hybrid_enabled')}</span>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">{t('agileSettings.hybrid_default_mode')}</span>
        <select name="default_mode" className="input w-48" defaultValue={st.default_mode} data-testid="agile-hybrid-default-mode">
          {modes.map((m) => <option key={m} value={m}>{t(`agileSettings.hybrid_mode_${m}`)}</option>)}
        </select>
      </label>
      <div className="flex flex-wrap gap-4">
        {modes.map((m) => (
          <label key={m} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name={`mode_${m}`} defaultChecked={st.modes.includes(m)} data-testid={`agile-hybrid-mode-${m}`} />
            {t(`agileSettings.hybrid_mode_${m}`)}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-4">
        {cadences.map((c) => (
          <label key={c} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name={`cadence_${c}`} defaultChecked={st.cadences.includes(c)} data-testid={`agile-hybrid-cadence-${c}`} />
            {t(`agileSettings.hybrid_cadence_${c}`)}
          </label>
        ))}
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="require_gate_review" className="mt-1" defaultChecked={st.require_gate_review} data-testid="agile-hybrid-gate-review" />
        <span className="font-semibold">{t('agileSettings.hybrid_gate_review')}</span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="allow_mode_change" className="mt-1" defaultChecked={st.allow_mode_change} data-testid="agile-hybrid-allow-change" />
        <span className="font-semibold">{t('agileSettings.hybrid_allow_change')}</span>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">{t('agileSettings.hybrid_mapping')}</span>
        <textarea name="hybrid_gate_sprint_mapping" className="input" dir="ltr" rows={3}
          defaultValue={JSON.stringify(st.hybrid_gate_sprint_mapping)} data-testid="agile-hybrid-mapping" />
        <span className="text-xs text-mute">{t('agileSettings.hybrid_mapping_note')}</span>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">{t('agileSettings.hybrid_reason')}</span>
        <input name="reason" required minLength={3} maxLength={500} className="input" data-testid="agile-hybrid-reason" />
      </label>
      <button type="submit" className="btn btn-accent" data-testid="agile-hybrid-save">{t('common.save')}</button>
    </form>
  );
}

export function AgileSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useAgileSettings(), set = useSetAgileSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="agile-settings-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, default_length_days: cur.default_length_days, max_length_days: cur.max_length_days, allow_scope_change_after_start: cur.allow_scope_change_after_start, velocity_window: cur.velocity_window };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const bad = v.default_length_days < 1 || v.default_length_days > 60 || v.max_length_days < 1 || v.max_length_days > 90 || v.default_length_days > v.max_length_days || v.velocity_window < 1 || v.velocity_window > 24;
  const num = (key: 'default_length_days' | 'max_length_days' | 'velocity_window', id: string, label: string, note: string, lo: number, hi: number) => (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-semibold">{label}</span>
      <input type="number" className="input w-28" min={lo} max={hi} data-testid={`agile-${id}`} disabled={ro || !v.enabled} value={v[key]} onChange={(e) => patch({ [key]: Math.trunc(Number(e.target.value) || 0) })} />
      <span className="text-xs text-mute">{note}</span>
    </label>
  );
  return (
    <div className="space-y-4">
    <section className="card space-y-4 p-4" data-testid="page-agile-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><CalendarRange size={16} aria-hidden />{t('agileSettings.title')}</h2>
        <p className="text-sm text-mute">{t('agileSettings.note')} <Link className="underline" to="/dashboard/agile" data-testid="agile-open-page">{t('agileSettings.open')}</Link></p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="agile-enabled" disabled={ro} checked={v.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('agileSettings.enabled')}</span><span className="block text-xs text-mute">{t('agileSettings.enabled_note')}</span></span>
      </label>
      <div className="flex flex-wrap gap-4">
        {num('default_length_days', 'default-length', t('agileSettings.default_length'), t('agileSettings.default_length_note'), 1, 60)}
        {num('max_length_days', 'max-length', t('agileSettings.max_length'), t('agileSettings.max_length_note'), 1, 90)}
        {num('velocity_window', 'window', t('agileSettings.window'), t('agileSettings.window_note'), 1, 24)}
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="agile-scope-change" disabled={ro || !v.enabled} checked={v.allow_scope_change_after_start} onChange={(e) => patch({ allow_scope_change_after_start: e.target.checked })} />
        <span><span className="font-semibold">{t('agileSettings.scope_change')}</span><span className="block text-xs text-mute">{t('agileSettings.scope_change_note')}</span></span>
      </label>
      {bad && <p role="alert" className="text-sm text-lateInk" data-testid="agile-settings-invalid">{t('agileSettings.invalid')}</p>}
      <p className="text-xs text-mute" data-testid="agile-settings-updated">
        {cur.updated_by && cur.updated_at ? t('agileSettings.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('agileSettings.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="agile-settings-readonly">{t('agileSettings.readonly')}</p>
        : <button className="btn btn-accent" data-testid="agile-settings-save" disabled={!dirty || bad} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro && !bad} needsReason label={t('agileSettings.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="agile-settings-dialog" title={t('agileSettings.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="agile-settings-confirm">{t('agileSettings.confirm')}</p>
        </FormDialog>
      )}
    </section>
    <HybridSettingsCard />
    </div>
  );
}
