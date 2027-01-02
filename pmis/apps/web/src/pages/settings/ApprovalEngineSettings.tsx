// Intentional settings-screen header (duplication ruling, clone 6, kept):
// each settings screen declares its own imports (query/mutation, FormDialog,
// toast, unsaved guard, Select) so its dependencies stay explicit per screen.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '@/api/client';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

interface Stage { area: string; register_key: string | null; seq: number; name_en: string; name_ar: string; rule: 'any_one' | 'all_members' | 'quorum'; is_active: boolean }
interface Sod { enabled: boolean; registers: string[]; apply_to_admins: boolean; break_glass_allowed: boolean }
interface State { enabled: boolean; escalate_workdays: number; separation_of_duties: Sod; areas: { key: string; name_en: string; name_ar: string }[]; stages: Stage[]; version: number; can_edit: boolean }

/**
 * Settings > Alerts > Approval engine: the complete state/approval engine settings in one clear
 * bilingual screen. The engine switch is off by default; stages are named per area with their
 * rule (any one, all members, quorum) and active flag. Admin chooses/activates/adds data only;
 * saving needs a reason, the If-Match version, step-up and writes an audit row.
 */
export function ApprovalEngineSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['approval-engine-settings'], queryFn: () => api.get<State>('/approval-engine') });
  const save = useMutation<State, ApiError, { version: number; reason: string; enabled: boolean; escalate_workdays: number; stages: Stage[]; separation_of_duties: Sod }>({
    mutationFn: ({ version, reason, enabled, escalate_workdays, stages, separation_of_duties }) => api.put('/approval-engine', { version, body: { enabled, escalate_workdays, stages, separation_of_duties, reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['approval-engine-settings'] }),
  });
  const [draft, setDraft] = useState<{ enabled: boolean; escalate_workdays: number; stages: Stage[]; sod: Sod } | null>(null);
  const [open, setOpen] = useState(false);
  useUnsavedGuard({ scope: 'inline', dirty: draft !== null, label: t('approvalEngineSet.title') });
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="approval-engine-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="approval-engine-loading" />;
  const v = draft ?? { enabled: q.data.enabled, escalate_workdays: q.data.escalate_workdays ?? 3, stages: q.data.stages, sod: q.data.separation_of_duties };
  const setStage = (i: number, patch: Partial<Stage>) => setDraft({ ...v, stages: v.stages.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const ar = i18n.language.startsWith('ar');
  return (
    <section className="card space-y-3 p-4" data-testid="page-approval-engine-settings">
      <div>
        <h2 className="font-bold">{t('approvalEngineSet.title')}</h2>
        <p className="text-sm text-mute">{t('approvalEngineSet.note')}</p>
        <p className="text-xs text-mute">{t('approvalEngineSet.off_by_default')}</p>
      </div>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" disabled={!q.data.can_edit} data-testid="approval-engine-enabled" checked={v.enabled}
          onChange={(e) => setDraft({ ...v, enabled: e.target.checked })} />
        {t('approvalEngineSet.enabled')}
      </label>
      <label className="block max-w-xs text-sm">{t('approvalEngineSet.escalate_workdays')}
        <input type="number" min={1} max={365} className="input mt-1 w-full" disabled={!q.data.can_edit} data-testid="approval-engine-escalate-workdays"
          value={v.escalate_workdays} onChange={(e) => setDraft({ ...v, escalate_workdays: Number(e.target.value) })} />
        <span className="mt-1 block text-xs text-mute">{t('approvalEngineSet.escalate_workdays_note')}</span></label>
      <p className="text-sm" data-testid="approval-engine-areas">
        {t('approvalEngineSet.areas')}: {q.data.areas.map((a) => (ar && a.name_ar ? a.name_ar : a.name_en)).join(' · ') || '—'}
      </p>
      <div className="space-y-2 rounded border border-line p-3" data-testid="approval-engine-sod">
        <h3 className="font-semibold">{t('approvalEngineSet.sod_title')}</h3>
        <p className="text-sm text-mute">{t('approvalEngineSet.sod_note')}</p>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" disabled={!q.data.can_edit} data-testid="sod-enabled" checked={v.sod.enabled}
            onChange={(e) => setDraft({ ...v, sod: { ...v.sod, enabled: e.target.checked } })} />
          {t('approvalEngineSet.sod_enabled')}
        </label>
        <label className="block text-sm">{t('approvalEngineSet.sod_registers')}
          <input className="input mt-1 w-full" dir="ltr" disabled={!q.data.can_edit} data-testid="sod-registers"
            value={v.sod.registers.join(', ')}
            onChange={(e) => setDraft({ ...v, sod: { ...v.sod, registers: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) } })} />
          <span className="mt-1 block text-xs text-mute">{t('approvalEngineSet.sod_registers_note')}</span></label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!q.data.can_edit} data-testid="sod-apply-admins" checked={v.sod.apply_to_admins}
            onChange={(e) => setDraft({ ...v, sod: { ...v.sod, apply_to_admins: e.target.checked } })} />
          {t('approvalEngineSet.sod_apply_admins')}</label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!q.data.can_edit} data-testid="sod-break-glass" checked={v.sod.break_glass_allowed}
            onChange={(e) => setDraft({ ...v, sod: { ...v.sod, break_glass_allowed: e.target.checked } })} />
          {t('approvalEngineSet.sod_break_glass')}</label>
      </div>
      <div className="space-y-2">
        <h3 className="font-semibold">{t('approvalEngineSet.stages')}</h3>
        {v.stages.length === 0 && <p className="text-sm text-mute" data-testid="approval-engine-no-stages">{t('approvalEngineSet.no_stages')}</p>}
        {v.stages.map((s, i) => (
          <div key={i} className="grid gap-2 rounded border border-line p-2 md:grid-cols-4" data-testid={`approval-engine-stage-${i}`}>
            <label className="block text-sm">{t('approvalEngineSet.area')}
              <input className="input mt-1 w-full" disabled={!q.data.can_edit} value={s.area} onChange={(e) => setStage(i, { area: e.target.value })} /></label>
            <label className="block text-sm">{t('approvalEngineSet.register_key')}
              <input className="input mt-1 w-full" dir="ltr" maxLength={60} disabled={!q.data.can_edit} data-testid={`approval-engine-stage-register-${i}`}
                value={s.register_key ?? ''} placeholder={t('approvalEngineSet.register_key_note')}
                onChange={(e) => setStage(i, { register_key: e.target.value.trim() || null })} /></label>
            <label className="block text-sm">{t('approvalEngineSet.seq')}
              <input type="number" min={1} max={9} className="input mt-1 w-full" disabled={!q.data.can_edit} value={s.seq} onChange={(e) => setStage(i, { seq: Number(e.target.value) })} /></label>
            <label className="block text-sm">{t('approvalEngineSet.name_en')}
              <input className="input mt-1 w-full" disabled={!q.data.can_edit} value={s.name_en} onChange={(e) => setStage(i, { name_en: e.target.value })} /></label>
            <label className="block text-sm">{t('approvalEngineSet.name_ar')}
              <input className="input mt-1 w-full" disabled={!q.data.can_edit} value={s.name_ar} onChange={(e) => setStage(i, { name_ar: e.target.value })} /></label>
            <label className="block text-sm">{t('approvalEngineSet.rule')}
              <Select className="input mt-1 w-full" disabled={!q.data.can_edit} value={s.rule} onChange={(e) => setStage(i, { rule: e.target.value as Stage['rule'] })}>
                <option value="any_one">{t('approvalEngineSet.rule_any_one')}</option>
                <option value="all_members">{t('approvalEngineSet.rule_all_members')}</option>
                <option value="quorum">{t('approvalEngineSet.rule_quorum')}</option>
              </Select></label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" disabled={!q.data.can_edit} checked={s.is_active} onChange={(e) => setStage(i, { is_active: e.target.checked })} />
              {t('approvalEngineSet.is_active')}</label>
            <button type="button" className="btn px-2 py-1 text-xs" disabled={!q.data.can_edit}
              onClick={() => setDraft({ ...v, stages: v.stages.filter((_, j) => j !== i) })}>{t('approvalEngineSet.remove')}</button>
          </div>
        ))}
        <button type="button" className="btn px-2 py-1 text-xs" disabled={!q.data.can_edit} data-testid="approval-engine-add-stage"
          onClick={() => setDraft({ ...v, stages: [...v.stages, { area: q.data.areas[0]?.key ?? '', register_key: null, seq: v.stages.length + 1, name_en: '', name_ar: '', rule: 'any_one', is_active: true }] })}>
          {t('approvalEngineSet.add_stage')}
        </button>
      </div>
      {q.data.can_edit ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="approval-engine-save" disabled={!draft} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="approval-engine-discard" disabled={!draft} onClick={() => setDraft(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="approval-engine-readonly">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="approval-engine-dialog" title={t('approvalEngineSet.title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: q.data.version, reason, enabled: v.enabled, escalate_workdays: v.escalate_workdays, stages: v.stages, separation_of_duties: v.sod }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
