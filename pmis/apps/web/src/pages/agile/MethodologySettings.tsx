import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';
import { METHODOLOGY_ROLES, useMethodologySettings, useSaveMethodologySettings, type Methodology, type MethodologyConfig } from '@/api/methodology';
import { useLinkageSettings, useSaveLinkageSettings, type LinkageSettings } from '@/api/methodology-linkage';

const METHODS: Methodology[] = ['waterfall', 'scrum', 'kanban', 'hybrid'];

/** Settings > PMO > Methodology & Agile (97033): every methodology.*
 * key is edited here with draft, reason, If-Match version and step-up. */
export function MethodologySettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useMethodologySettings();
  const save = useSaveMethodologySettings();
  const lq = useLinkageSettings();
  const lsave = useSaveLinkageSettings();
  const [ldraft, setLdraft] = useState<Omit<LinkageSettings, 'version'> | null>(null);
  const [lopen, setLopen] = useState(false);
  const [draft, setDraft] = useState<MethodologyConfig | null>(null);
  const [open, setOpen] = useState(false);
  useUnsavedGuard({ scope: 'inline', dirty: draft !== null, label: t('methodology.title') });
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="methodology-settings-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="methodology-settings-loading" />;
  const raw = draft ?? q.data;
  const v: MethodologyConfig = { ...raw,
    scrum: { require_sprint_goal: true, capacity_mode: 'warn', velocity_window: 3,
      dor: { mode: 'block', require_estimate: true, require_assignee: false,
        require_acceptance_criteria: true,
        checklist: ['acceptance_criteria_defined', 'estimate_agreed'] },
      dod: { mode: 'block', require_acceptance_criteria: true,
        require_no_open_children: true,
        checklist: ['acceptance_criteria_met', 'reviewed'] }, ...raw.scrum },
    kanban: { expedite_wip_bypass: true, aging_wip_warn_hours: 72,
      throughput_window_days: 30, ...raw.kanban },
    hybrid: { agile_track_weight_percent: 50, auto_rollup: true, ...raw.hybrid } };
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
          onChange={(e) => { const m = e.target.value as Methodology; set({ default_methodology: m, workflow_scheme: m === 'waterfall' ? 'waterfall_ms' : m === 'hybrid' ? 'hybrid_stage_gate' : m }); }}>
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
        <label className="block max-w-sm text-sm">{t('methodology.estimation_unit')}
          <Select className="input mt-1 w-full" data-testid="methodology-estimation-unit" value={v.scrum.estimation_unit}
            onChange={(e) => set({ scrum: { ...v.scrum, estimation_unit: e.target.value as 'story_points' | 'hours' } })}>
            <option value="story_points">{t('methodology.story_points')}</option>
            <option value="hours">{t('methodology.hours')}</option>
          </Select></label>
        {check(t('methodology.require_sprint_goal'), 'methodology-require-goal',
          v.scrum.require_sprint_goal ?? true,
          (b) => set({ scrum: { ...v.scrum, require_sprint_goal: b } }))}
        <label className="block max-w-sm text-sm">{t('methodology.capacity_mode')}
          <Select className="input mt-1 w-full" data-testid="methodology-capacity-mode"
            value={v.scrum.capacity_mode ?? 'warn'}
            onChange={(e) => set({ scrum: { ...v.scrum,
              capacity_mode: e.target.value as 'warn' | 'block' } })}>
            <option value="warn">{t('methodology.wip_warn')}</option>
            <option value="block">{t('methodology.wip_block')}</option>
          </Select></label>
        {num(t('methodology.velocity_window'), 'methodology-velocity-window',
          v.scrum.velocity_window ?? 3,
          (n) => set({ scrum: { ...v.scrum, velocity_window: n } }), 1, 24)}
        {(['dor', 'dod'] as const).map((k) => {
          const rule = v.scrum[k];
          if (!rule) return null;
          const patch = (p: Record<string, unknown>) =>
            set({ scrum: { ...v.scrum, [k]: { ...rule, ...p } } });
          return (
            <fieldset key={k} className="space-y-2 rounded border border-line p-3">
              <legend className="px-1 font-semibold">
                {t(k === 'dor' ? 'methodology.definition_of_ready' : 'methodology.definition_of_done')}</legend>
              <label className="block max-w-sm text-sm">{t('methodology.enforcement_mode')}
                <Select className="input mt-1 w-full" data-testid={`methodology-${k}-mode`}
                  value={rule.mode}
                  onChange={(e) => patch({ mode: e.target.value })}>
                  {['off', 'warn', 'block'].map((m) =>
                    <option key={m} value={m}>{t(`methodology.mode_${m}`)}</option>)}
                </Select></label>
              {check(t('methodology.require_acceptance_criteria'),
                `methodology-${k}-require-ac`, rule.require_acceptance_criteria,
                (b) => patch({ require_acceptance_criteria: b }))}
              {k === 'dor' && check(t('methodology.require_estimate'),
                'methodology-dor-require-estimate',
                (rule as { require_estimate?: boolean }).require_estimate ?? true,
                (b) => patch({ require_estimate: b }))}
              {k === 'dor' && check(t('methodology.require_assignee'),
                'methodology-dor-require-assignee',
                (rule as { require_assignee?: boolean }).require_assignee ?? false,
                (b) => patch({ require_assignee: b }))}
              {k === 'dod' && check(t('methodology.require_no_open_children'),
                'methodology-dod-require-no-children',
                (rule as { require_no_open_children?: boolean }).require_no_open_children ?? true,
                (b) => patch({ require_no_open_children: b }))}
              <label className="block max-w-md text-sm">{t('methodology.checklist_keys')}
                <input className="input mt-1 w-full" data-testid={`methodology-${k}-checklist`}
                  value={rule.checklist.join(', ')}
                  onChange={(e) => patch({ checklist: e.target.value.split(',')
                    .map((x) => x.trim()).filter(Boolean).slice(0, 30) })} /></label>
            </fieldset>);
        })}
      </fieldset>
      <fieldset className="space-y-2 rounded border border-line p-3">
        <legend className="px-1 font-semibold">{t('methodology.kanban')}</legend>
        <label className="block max-w-sm text-sm">{t('methodology.wip_mode')}
          <Select className="input mt-1 w-full" data-testid="methodology-wip-mode" value={v.kanban.wip_mode}
            onChange={(e) => set({ kanban: { ...v.kanban, wip_mode: e.target.value as 'warn' | 'block' } })}>
            <option value="warn">{t('methodology.wip_warn')}</option>
            <option value="block">{t('methodology.wip_block')}</option>
          </Select></label>
        {(['backlog', 'ready', 'in_progress', 'review'] as const).map((col) => (
          <span key={col}>{num(`${t('methodology.wip_limit')} — ${t(`methodology.column_${col}`)}`,
            `methodology-wip-${col}`, v.kanban.wip_limits[col],
            (n) => set({ kanban: { ...v.kanban, wip_limits: { ...v.kanban.wip_limits, [col]: n } } }))}</span>
        ))}
        <label className="block max-w-md text-sm">{t('methodology.swimlanes')}
          <input className="input mt-1 w-full" data-testid="methodology-swimlanes"
            value={v.kanban.swimlanes.join(', ')}
            onChange={(e) => set({ kanban: { ...v.kanban,
              swimlanes: e.target.value.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20) } })} /></label>
        <fieldset className="space-y-1">
          <legend className="text-sm font-semibold">{t('methodology.service_classes')}</legend>
          {(['expedite', 'standard', 'fixed_date', 'intangible'] as const).map((c) => (
            <span key={c}>{check(t(`methodology.service_${c}`), `methodology-service-${c}`,
              v.kanban.service_classes.includes(c),
              (b) => set({ kanban: { ...v.kanban, service_classes: b
                ? [...v.kanban.service_classes, c]
                : v.kanban.service_classes.filter((x) => x !== c) } }))}</span>
          ))}
        </fieldset>
        {(['expedite', 'standard', 'fixed_date', 'intangible'] as const).map((c) => (
          <span key={c}>{num(`${t('methodology.sla_hours')} — ${t(`methodology.service_${c}`)}`,
            `methodology-sla-${c}`, v.kanban.sla_hours[c],
            (n) => set({ kanban: { ...v.kanban, sla_hours: { ...v.kanban.sla_hours, [c]: n } } }), 1, 8760)}</span>
        ))}
        {check(t('methodology.expedite_wip_bypass'), 'methodology-expedite-bypass',
          v.kanban.expedite_wip_bypass ?? true,
          (b) => set({ kanban: { ...v.kanban, expedite_wip_bypass: b } }))}
        {num(t('methodology.aging_wip_warn_hours'), 'methodology-aging-warn-hours',
          v.kanban.aging_wip_warn_hours ?? 72,
          (n) => set({ kanban: { ...v.kanban, aging_wip_warn_hours: n } }), 1, 8760)}
        {num(t('methodology.throughput_window_days'), 'methodology-throughput-window',
          v.kanban.throughput_window_days ?? 30,
          (n) => set({ kanban: { ...v.kanban, throughput_window_days: n } }), 1, 365)}
      </fieldset>
      <fieldset className="space-y-2 rounded border border-line p-3">
        <legend className="px-1 font-semibold">{t('methodology.hybrid')}</legend>
        {check(t('methodology.stage_gates_enabled'), 'methodology-hybrid-gates', v.hybrid.stage_gates_enabled,
          (b) => set({ hybrid: { ...v.hybrid, stage_gates_enabled: b } }))}
        {num(t('methodology.fix_flex_tolerance'), 'methodology-hybrid-tolerance',
          v.hybrid.fix_flex_tolerance_percent,
          (n) => set({ hybrid: { ...v.hybrid, fix_flex_tolerance_percent: n } }), 0, 100)}
        {num(t('methodology.agile_track_weight'), 'methodology-agile-track-weight',
          v.hybrid.agile_track_weight_percent ?? 50,
          (n) => set({ hybrid: { ...v.hybrid, agile_track_weight_percent: n } }), 0, 100)}
        {check(t('methodology.auto_rollup'), 'methodology-auto-rollup',
          v.hybrid.auto_rollup ?? true,
          (b) => set({ hybrid: { ...v.hybrid, auto_rollup: b } }))}
      </fieldset>
      <label className="block max-w-sm text-sm">{t('methodology.escalation_authority')}
        <Select className="input mt-1 w-full" data-testid="methodology-escalation-authority" value={v.hybrid.escalation_authority}
          onChange={(e) => set({ hybrid: { ...v.hybrid, escalation_authority: e.target.value } })}>
          <option value="steering_committee">{t('methodology.authority_steering_committee')}</option>
          <option value="pmo">{t('methodology.authority_pmo')}</option>
          <option value="sponsor">{t('methodology.authority_sponsor')}</option>
        </Select></label>
      <label className="block max-w-sm text-sm">{t('methodology.workflow_scheme')}
        <Select className="input mt-1 w-full" data-testid="methodology-workflow-scheme" value={v.workflow_scheme} disabled>
          <option value="waterfall_ms">{t('methodology.scheme_waterfall_ms')}</option>
          <option value="scrum">{t('methodology.scrum')}</option>
          <option value="kanban">{t('methodology.kanban')}</option>
          <option value="hybrid_stage_gate">{t('methodology.scheme_hybrid_stage_gate')}</option>
        </Select></label>
      <fieldset className="space-y-1 rounded border border-line p-3">
        <legend className="px-1 font-semibold">{t('methodology.required_roles')}</legend>
        {METHODOLOGY_ROLES.map((r) => (
          <span key={r}>{check(t(`methodology.role_${r}`), `methodology-required-${r}`,
            v.required_roles.includes(r),
            (b) => set({ required_roles: b ? [...v.required_roles, r]
              : v.required_roles.filter((x) => x !== r) }))}</span>
        ))}
      </fieldset>
      {check(t('methodology.ai_suggestions'), 'methodology-ai-enabled', v.ai.suggestions_enabled,
        (b) => set({ ai: { ...v.ai, suggestions_enabled: b } }))}
      <p className="text-sm text-mute" data-testid="methodology-ai-provider">{t('methodology.ai_provider')}: {t('methodology.ai_local')} · {t('methodology.human_in_the_loop')} · can_execute=false. {t('methodology.ai_note')}</p>
      {lq.data && (() => { const lv = ldraft ?? lq.data;
        const lset = (patch: Partial<Omit<LinkageSettings, 'version'>>) =>
          setLdraft({ ...lv, ...patch });
        return (
      <fieldset className="space-y-2 rounded border border-line p-3" data-testid="methodology-linkage-settings">
        <legend className="px-1 font-semibold">{t('methodology.linkage_settings')}</legend>
        {check(t('methodology.linkage_enabled'), 'methodology-linkage-enabled', lv.enabled,
          (b) => lset({ enabled: b }))}
        {num(t('methodology.linkage_aging_hours'), 'methodology-linkage-aging-hours',
          lv.aging_hours, (n) => lset({ aging_hours: n }), 1, 8760)}
        {num(t('methodology.linkage_sprint_warn_days'), 'methodology-linkage-sprint-warn',
          lv.sprint_warn_days, (n) => lset({ sprint_warn_days: n }), 0, 60)}
        {num(t('methodology.linkage_gate_warn_days'), 'methodology-linkage-gate-warn',
          lv.gate_warn_days, (n) => lset({ gate_warn_days: n }), 0, 60)}
        {check(t('methodology.linkage_notify_wip'), 'methodology-linkage-notify-wip', lv.notify_wip,
          (b) => lset({ notify_wip: b }))}
        {check(t('methodology.linkage_notify_aging'), 'methodology-linkage-notify-aging', lv.notify_aging,
          (b) => lset({ notify_aging: b }))}
        {check(t('methodology.linkage_notify_sprint'), 'methodology-linkage-notify-sprint', lv.notify_sprint,
          (b) => lset({ notify_sprint: b }))}
        {check(t('methodology.linkage_notify_gate'), 'methodology-linkage-notify-gate', lv.notify_gate,
          (b) => lset({ notify_gate: b }))}
        {check(t('methodology.linkage_notify_handover'), 'methodology-linkage-notify-handover', lv.notify_handover,
          (b) => lset({ notify_handover: b }))}
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="methodology-linkage-save" disabled={!ldraft} onClick={() => setLopen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="methodology-linkage-discard" disabled={!ldraft} onClick={() => setLdraft(null)}>{t('common.cancel')}</button>
        </div>
        {lopen && (
          <FormDialog open onClose={() => setLopen(false)} testid="methodology-linkage-dialog" title={t('methodology.linkage_settings')} busy={lsave.isPending}
            error={lsave.isError ? errText(lsave.error, t) : null}
            onSubmit={(reason) => lsave.mutate({ version: lq.data.version, reason, body: lv },
              { onSuccess: () => { toast(t('settings.audited')); setLopen(false); setLdraft(null); } })} />
        )}
      </fieldset>); })()}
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
