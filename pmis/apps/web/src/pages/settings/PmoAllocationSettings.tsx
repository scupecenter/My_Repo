import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '@/api/client';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { usePmoSettings, useSavePmoSettings } from '@/api/pmoFoundation';
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { InitiationDraftsPanel } from '@/components/InitiationDraftsPanel';
import { Select } from '@/components/ui/Select';

interface Values {
  default_mode: string;
  default_weekly_hours: number;
  over_allocation_pct: number;
  request_ttl_days: number;
  simulation_weeks: number;
  notify_decisions: boolean;
  reallocation_enabled: boolean;
  reallocation_go_live_weight: number;
  reallocation_capacity_weight: number;
  reallocation_min_score: number;
  reallocation_horizon_weeks: number;
  qualification_guard_enabled: boolean;
  qualification_mode: string;
  critical_skill_codes: string[];
  critical_skill_requirements: { skill_code: string; min_level?: string | null; mandatory_certificate?: boolean; certificate_code?: string | null; require_evidence?: boolean; require_expiry?: boolean }[];
  qualification_warn_days: number;
  qualification_waiver_enabled: boolean;
  qualification_waiver_max_days: number;
  qualification_notify_enabled: boolean;
  qualification_warn_only: boolean;
  qualification_min_levels: Record<string, string>;
  qualification_proof_required_skills: string[];
  qualification_certificate_codes: Record<string, string>;
  initiation_ai_draft_enabled: boolean;
}
interface Doc { version?: number; can_edit?: boolean; settings?: Record<string, unknown>; [k: string]: unknown }

/**
 * Complete settings screen (full-settings rule): every option is clear, simple and bilingual,
 * switches are off by default, and an admin only chooses, activates and adds data — no coding.
 * Saved through the carrier's own guarded door with a reason, If-Match version and audit.
 */
function PmoAllocationCarrierSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['pmoAllocSet-settings'], queryFn: () => api.get<Doc>('/settings/pmo-allocation') });
  const save = useMutation<Doc, ApiError, { version: number; reason: string; v: Values }>({
    mutationFn: ({ version, reason, v }) => api.put('/settings/pmo-allocation', { version, body: { ...v, reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['pmoAllocSet-settings'] }),
  });
  const [draft, setDraft] = useState<Values | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="pmoAllocSet-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="pmoAllocSet-loading" />;
  const src = q.data as unknown as Record<string, unknown>;
  const loaded: Values = { default_mode: (src.default_mode as never) ?? 'hours', default_weekly_hours: (src.default_weekly_hours as never) ?? 40, over_allocation_pct: (src.over_allocation_pct as never) ?? 100, request_ttl_days: (src.request_ttl_days as never) ?? 14, simulation_weeks: (src.simulation_weeks as never) ?? 12, notify_decisions: (src.notify_decisions as never) ?? false, reallocation_enabled: (src.reallocation_enabled as never) ?? false, reallocation_go_live_weight: (src.reallocation_go_live_weight as never) ?? 60, reallocation_capacity_weight: (src.reallocation_capacity_weight as never) ?? 40, reallocation_min_score: (src.reallocation_min_score as never) ?? 50, reallocation_horizon_weeks: (src.reallocation_horizon_weeks as never) ?? 8, qualification_guard_enabled: (src.qualification_guard_enabled as never) ?? false, qualification_mode: (src.qualification_mode as never) ?? ((src.qualification_guard_enabled as never) ? 'block' : 'off'), critical_skill_codes: (src.critical_skill_codes as never) ?? [], critical_skill_requirements: (src.critical_skill_requirements as never) ?? [], qualification_warn_days: (src.qualification_warn_days as never) ?? 30, qualification_waiver_enabled: (src.qualification_waiver_enabled as never) ?? true, qualification_waiver_max_days: (src.qualification_waiver_max_days as never) ?? 366, qualification_notify_enabled: (src.qualification_notify_enabled as never) ?? false, qualification_warn_only: (src.qualification_warn_only as never) ?? ((src.qualification_mode as never) === 'warn'), qualification_min_levels: (src.qualification_min_levels as never) ?? {}, qualification_proof_required_skills: (src.qualification_proof_required_skills as never) ?? [], qualification_certificate_codes: (src.qualification_certificate_codes as never) ?? {}, initiation_ai_draft_enabled: (src.initiation_ai_draft_enabled as never) ?? false };
  const v = draft ?? loaded;
  const set = (next: Values) => setDraft(next);
  // One requirement, two views: editing either the requirements list or the
  // per-skill maps rewrites the other view, so a cleared value stays cleared.
  type Req = Values['critical_skill_requirements'][number];
  const fromRequirements = (base: Values, requirements: Req[]): Values => ({
    ...base, critical_skill_requirements: requirements,
    critical_skill_codes: [...new Set([...(base.critical_skill_codes ?? []), ...requirements.map((r) => r.skill_code)])],
    qualification_min_levels: Object.fromEntries(requirements.filter((r) => r.min_level).map((r) => [r.skill_code, r.min_level as string])),
    qualification_proof_required_skills: requirements.filter((r) => r.mandatory_certificate).map((r) => r.skill_code),
    qualification_certificate_codes: Object.fromEntries(requirements.filter((r) => r.certificate_code).map((r) => [r.skill_code, r.certificate_code as string])),
  });
  const fromMaps = (base: Values): Values => {
    const codes = [...new Set([...Object.keys(base.qualification_min_levels ?? {}),
      ...(base.qualification_proof_required_skills ?? []), ...Object.keys(base.qualification_certificate_codes ?? {})])];
    const requirements = codes.map((code) => {
      const old = (base.critical_skill_requirements ?? []).find((r) => r.skill_code === code);
      return { skill_code: code, min_level: base.qualification_min_levels?.[code] ?? null,
        mandatory_certificate: (base.qualification_proof_required_skills ?? []).includes(code) || !!base.qualification_certificate_codes?.[code],
        certificate_code: base.qualification_certificate_codes?.[code] ?? null,
        require_evidence: old?.require_evidence ?? false, require_expiry: old?.require_expiry ?? false };
    });
    return fromRequirements(base, requirements);
  };
  const canEdit = q.data.can_edit !== false;
  return (
    <section className="card space-y-3 p-4" data-testid="page-pmoAllocSet-settings">
      <div>
        <h2 className="font-bold">{t('pmoAllocSet.title')}</h2>
        <p className="text-sm text-mute">{t('pmoAllocSet.note')}</p>
        <p className="text-xs text-mute">{t('pmoAllocSet.off_by_default')}</p>
      </div>
      <label className="block text-sm font-semibold">{t('pmoAllocSet.default_mode')}
        <Select className="input mt-1 w-56 font-normal" disabled={!canEdit} data-testid="pmoAllocSet-default_mode" value={v.default_mode} onChange={(e) => set({ ...v, default_mode: e.target.value })}><option value="hours">{t('pmoAllocSet.default_mode_hours')}</option><option value="percent">{t('pmoAllocSet.default_mode_percent')}</option></Select>
        <span className="block text-xs font-normal text-mute">{t('pmoAllocSet.default_mode_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoAllocSet.default_weekly_hours')}
        <input type="number" min={1} max={168} className="input mt-1 w-32 font-normal" disabled={!canEdit}
          data-testid="pmoAllocSet-default_weekly_hours" value={v.default_weekly_hours} onChange={(e) => set({ ...v, default_weekly_hours: Number(e.target.value) })} />
        <span className="block text-xs font-normal text-mute">{t('pmoAllocSet.default_weekly_hours_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoAllocSet.over_allocation_pct')}
        <input type="number" min={50} max={300} className="input mt-1 w-32 font-normal" disabled={!canEdit}
          data-testid="pmoAllocSet-over_allocation_pct" value={v.over_allocation_pct} onChange={(e) => set({ ...v, over_allocation_pct: Number(e.target.value) })} />
        <span className="block text-xs font-normal text-mute">{t('pmoAllocSet.over_allocation_pct_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoAllocSet.request_ttl_days')}
        <input type="number" min={1} max={180} className="input mt-1 w-32 font-normal" disabled={!canEdit}
          data-testid="pmoAllocSet-request_ttl_days" value={v.request_ttl_days} onChange={(e) => set({ ...v, request_ttl_days: Number(e.target.value) })} />
        <span className="block text-xs font-normal text-mute">{t('pmoAllocSet.request_ttl_days_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoAllocSet.simulation_weeks')}
        <input type="number" min={1} max={52} className="input mt-1 w-32 font-normal" disabled={!canEdit}
          data-testid="pmoAllocSet-simulation_weeks" value={v.simulation_weeks} onChange={(e) => set({ ...v, simulation_weeks: Number(e.target.value) })} />
        <span className="block text-xs font-normal text-mute">{t('pmoAllocSet.simulation_weeks_hint')}</span>
      </label>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" disabled={!canEdit} data-testid="pmoAllocSet-notify_decisions" checked={v.notify_decisions === true} onChange={(e) => set({ ...v, notify_decisions: e.target.checked })} />
        <span>{t('pmoAllocSet.notify_decisions')}<span className="block text-xs font-normal text-mute">{t('pmoAllocSet.notify_decisions_hint')}</span></span>
      </label>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" disabled={!canEdit} data-testid="pmoAllocSet-reallocation_enabled" checked={v.reallocation_enabled === true} onChange={(e) => set({ ...v, reallocation_enabled: e.target.checked })} />
        <span>{t('pmoAllocSet.reallocation_enabled')}<span className="block text-xs font-normal text-mute">{t('pmoAllocSet.reallocation_enabled_hint')}</span></span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoAllocSet.reallocation_go_live_weight')}
        <input type="number" min={0} max={100} className="input mt-1 w-32 font-normal" disabled={!canEdit}
          data-testid="pmoAllocSet-reallocation_go_live_weight" value={v.reallocation_go_live_weight} onChange={(e) => set({ ...v, reallocation_go_live_weight: Number(e.target.value) })} />
        <span className="block text-xs font-normal text-mute">{t('pmoAllocSet.reallocation_go_live_weight_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoAllocSet.reallocation_capacity_weight')}
        <input type="number" min={0} max={100} className="input mt-1 w-32 font-normal" disabled={!canEdit}
          data-testid="pmoAllocSet-reallocation_capacity_weight" value={v.reallocation_capacity_weight} onChange={(e) => set({ ...v, reallocation_capacity_weight: Number(e.target.value) })} />
        <span className="block text-xs font-normal text-mute">{t('pmoAllocSet.reallocation_capacity_weight_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoAllocSet.reallocation_min_score')}
        <input type="number" min={0} max={100} className="input mt-1 w-32 font-normal" disabled={!canEdit}
          data-testid="pmoAllocSet-reallocation_min_score" value={v.reallocation_min_score} onChange={(e) => set({ ...v, reallocation_min_score: Number(e.target.value) })} />
        <span className="block text-xs font-normal text-mute">{t('pmoAllocSet.reallocation_min_score_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoAllocSet.reallocation_horizon_weeks')}
        <input type="number" min={1} max={26} className="input mt-1 w-32 font-normal" disabled={!canEdit}
          data-testid="pmoAllocSet-reallocation_horizon_weeks" value={v.reallocation_horizon_weeks} onChange={(e) => set({ ...v, reallocation_horizon_weeks: Number(e.target.value) })} />
        <span className="block text-xs font-normal text-mute">{t('pmoAllocSet.reallocation_horizon_weeks_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoAllocSet.qualification_mode')}
        <Select className="input mt-1 w-56 font-normal" disabled={!canEdit} data-testid="pmoAllocSet-qualification_mode" value={v.qualification_mode} onChange={(e) => set({ ...v, qualification_mode: e.target.value, qualification_guard_enabled: e.target.value !== 'off', qualification_warn_only: e.target.value === 'warn' })}>
          <option value="off">{t('pmoAllocSet.qualification_mode_off')}</option>
          <option value="warn">{t('pmoAllocSet.qualification_mode_warn')}</option>
          <option value="block">{t('pmoAllocSet.qualification_mode_block')}</option>
        </Select>
        <span className="block text-xs font-normal text-mute">{t('pmoAllocSet.qualification_mode_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoAllocSet.critical_skill_codes')}
        <input type="text" className="input mt-1 w-96 font-normal" disabled={!canEdit}
          data-testid="pmoAllocSet-critical_skill_codes" value={(v.critical_skill_codes ?? []).join(', ')}
          onChange={(e) => set({ ...v, critical_skill_codes: e.target.value.split(',').map((c) => c.trim().toLowerCase()).filter((c) => /^[a-z0-9_]{2,30}$/.test(c)) })} />
        <span className="block text-xs font-normal text-mute">{t('pmoAllocSet.critical_skill_codes_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoAllocSet.critical_skill_requirements')}
        <textarea className="input mt-1 w-full font-normal" rows={3} disabled={!canEdit} dir="ltr"
          data-testid="pmoAllocSet-critical_skill_requirements"
          value={(v.critical_skill_requirements ?? []).map((r) => [r.skill_code, r.min_level ?? '', r.certificate_code ?? '', r.require_evidence ? 'evidence' : '', r.require_expiry ? 'expiry' : ''].join(' | ')).join('\n')}
          onChange={(e) => {
            const requirements = e.target.value.split('\n').map((line) => line.split('|').map((x) => x.trim()))
              .filter((parts) => /^[a-z0-9_]{2,30}$/.test(parts[0] ?? ''))
              .map((parts) => ({
                skill_code: parts[0]!,
                min_level: ['Awareness', 'Practitioner', 'Advanced', 'Trainer'].includes(parts[1] ?? '') ? parts[1]! : null,
                mandatory_certificate: !!(parts[2] ?? ''),
                certificate_code: (parts[2] ?? '') || null,
                require_evidence: (parts[3] ?? '').toLowerCase() === 'evidence',
                require_expiry: (parts[4] ?? '').toLowerCase() === 'expiry',
              }));
            set(fromRequirements(v, requirements));
          }} />
        <span className="block text-xs font-normal text-mute">{t('pmoAllocSet.critical_skill_requirements_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoAllocSet.qualification_min_levels')}
        <input type="text" className="input mt-1 w-96 font-normal" disabled={!canEdit}
          data-testid="pmoAllocSet-qualification_min_levels" value={Object.entries(v.qualification_min_levels ?? {}).map(([k, lvl]) => `${k}:${lvl}`).join(', ')}
          onChange={(e) => set(fromMaps({ ...v, qualification_min_levels: Object.fromEntries(e.target.value.split(',').map((pair) => pair.split(':').map((x) => x.trim())).filter(([k, lvl]) => /^[a-z0-9_]{2,30}$/.test(k ?? '') && ['Awareness', 'Practitioner', 'Advanced', 'Trainer'].includes(lvl ?? ''))) }))} />
        <span className="block text-xs font-normal text-mute">{t('pmoAllocSet.qualification_min_levels_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoAllocSet.qualification_proof_required_skills')}
        <input type="text" className="input mt-1 w-96 font-normal" disabled={!canEdit}
          data-testid="pmoAllocSet-qualification_proof_required_skills" value={(v.qualification_proof_required_skills ?? []).join(', ')}
          onChange={(e) => set(fromMaps({ ...v, qualification_proof_required_skills: e.target.value.split(',').map((c) => c.trim().toLowerCase()).filter((c) => /^[a-z0-9_]{2,30}$/.test(c)) }))} />
        <span className="block text-xs font-normal text-mute">{t('pmoAllocSet.qualification_proof_required_skills_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoAllocSet.qualification_certificate_codes')}
        <input type="text" className="input mt-1 w-96 font-normal" disabled={!canEdit}
          data-testid="pmoAllocSet-qualification_certificate_codes" value={Object.entries(v.qualification_certificate_codes ?? {}).map(([k, c]) => `${k}:${c}`).join(', ')}
          onChange={(e) => set(fromMaps({ ...v, qualification_certificate_codes: Object.fromEntries(e.target.value.split(',').map((pair) => pair.split(':').map((x) => x.trim().toLowerCase())).filter(([k, c]) => /^[a-z0-9_]{2,30}$/.test(k ?? '') && /^[a-z0-9_]{2,60}$/.test(c ?? ''))) }))} />
        <span className="block text-xs font-normal text-mute">{t('pmoAllocSet.qualification_certificate_codes_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoAllocSet.qualification_warn_days')}
        <input type="number" min={0} max={365} className="input mt-1 w-32 font-normal" disabled={!canEdit}
          data-testid="pmoAllocSet-qualification_warn_days" value={v.qualification_warn_days} onChange={(e) => set({ ...v, qualification_warn_days: Number(e.target.value) })} />
        <span className="block text-xs font-normal text-mute">{t('pmoAllocSet.qualification_warn_days_hint')}</span>
      </label>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" disabled={!canEdit} data-testid="pmoAllocSet-qualification_waiver_enabled" checked={v.qualification_waiver_enabled === true} onChange={(e) => set({ ...v, qualification_waiver_enabled: e.target.checked })} />
        <span>{t('pmoAllocSet.qualification_waiver_enabled')}<span className="block text-xs font-normal text-mute">{t('pmoAllocSet.qualification_waiver_enabled_hint')}</span></span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoAllocSet.qualification_waiver_max_days')}
        <input type="number" min={1} max={730} className="input mt-1 w-32 font-normal" disabled={!canEdit}
          data-testid="pmoAllocSet-qualification_waiver_max_days" value={v.qualification_waiver_max_days} onChange={(e) => set({ ...v, qualification_waiver_max_days: Number(e.target.value) })} />
        <span className="block text-xs font-normal text-mute">{t('pmoAllocSet.qualification_waiver_max_days_hint')}</span>
      </label>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" disabled={!canEdit} data-testid="pmoAllocSet-qualification_notify_enabled" checked={v.qualification_notify_enabled === true} onChange={(e) => set({ ...v, qualification_notify_enabled: e.target.checked })} />
        <span>{t('pmoAllocSet.qualification_notify_enabled')}<span className="block text-xs font-normal text-mute">{t('pmoAllocSet.qualification_notify_enabled_hint')}</span></span>
      </label>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" disabled={!canEdit} data-testid="pmoAllocSet-initiation_ai_draft_enabled" checked={v.initiation_ai_draft_enabled === true} onChange={(e) => set({ ...v, initiation_ai_draft_enabled: e.target.checked })} />
        <span>{t('pmoAllocSet.initiation_ai_draft_enabled')}<span className="block text-xs font-normal text-mute">{t('pmoAllocSet.initiation_ai_draft_enabled_hint')}</span></span>
      </label>
      {canEdit ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="pmoAllocSet-save" disabled={!draft} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="pmoAllocSet-discard" disabled={!draft} onClick={() => setDraft(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="pmoAllocSet-readonly">{t('tstd.settings_read_only')}</p>}
      {/* Intentional PMO settings pattern (duplication ruling, clone 9, kept):
          each section saves its own document section with version + reason
          through its own dialog/testid; not extracted across sections. */}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="pmoAllocSet-dialog" title={t('pmoAllocSet.title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: q.data.version ?? 0, reason, v }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}

/** Settings, PMO, Allocation (contract 0.15.9643): the allocation section of the PMO settings document. */
function PmoAllocationFoundationSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePmoSettings();
  const save = useSavePmoSettings();
  const [draft, setDraft] = useState<{ default_weekly_hours: number; allow_overload: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <section className="card p-4" data-testid="page-pmo-allocation-settings">
        <QueryFallback queries={[q]} testid="pmo-allocation-settings-loading" />
      </section>
    );
  const s = q.data;
  const row = draft ?? s.allocation;
  const invalid = !Number.isInteger(row.default_weekly_hours) || row.default_weekly_hours < 1 || row.default_weekly_hours > 168;
  return (
    <section className="card space-y-4 p-4" data-testid="page-pmo-allocation-settings">
      <h2 className="font-bold">{t("pmo.allocation_title")}</h2>
      <label className="block text-sm font-semibold" htmlFor="pmo-allocation-hours">
        {t("pmo.allocation_weekly_hours")}
      </label>
      <input
        id="pmo-allocation-hours"
        data-testid="pmo-allocation-hours"
        className="input"
        type="number"
        min={1}
        max={168}
        value={row.default_weekly_hours}
        onChange={(e) => setDraft({ ...row, default_weekly_hours: Number(e.target.value) })}
      />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="pmo-allocation-overload" checked={row.allow_overload} onChange={(e) => setDraft({ ...row, allow_overload: e.target.checked })} />
        {t("pmo.allocation_allow_overload")}
      </label>
      <div>
        <button type="button" className="btn btn-accent" data-testid="pmo-allocation-save" disabled={invalid} onClick={() => setOpen(true)}>
          {t("common.save")}
        </button>
      </div>
      <UnsavedGuard scope="settings" dirty={draft !== null} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: { reason, allocation: row } }, { onSuccess: () => { toast(t("pmo.allocation_saved")); setOpen(false); setDraft(null); res(true); }, onError: () => res(false) }))} />
      <FormDialog
        open={open}
        onClose={() => setOpen(false)}
        title={t("pmo.allocation_title")}
        testid="pmo-allocation-save-dialog"
        busy={save.isPending}
        error={save.error ? errText(save.error, t) : null}
        onSubmit={(reason) =>
          save.mutate(
            { version: s.version, body: { reason, allocation: row } },
            { onSuccess: () => { toast(t("pmo.allocation_saved")); setOpen(false); setDraft(null); } },
          )
        }
      >
        <p className="text-sm">{t("pmo.save_confirm")}</p>
      </FormDialog>
    </section>
  );
}

/** Both allocation settings doors in one screen: the PMO settings document section and the allocation carrier settings. */
export function PmoAllocationSettings() {
  return (
    <>
      <PmoAllocationFoundationSettings />
      <PmoAllocationCarrierSettings />
      <InitiationDraftsPanel endpoint="/pmo/initiation-resource-drafts" testid="initiation-resource-drafts"
        titleAr="مسودات تأسيس الموارد المحفوظة" titleEn="Saved initiation resource AI drafts" />
    </>
  );
}
