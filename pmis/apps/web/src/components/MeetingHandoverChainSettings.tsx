import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import {
  useChainDrain, useChainSettings, useSaveChainSettings, type ChainSettings,
} from '@/api/meetingHandoverChain';

/**
 * Gaps 4+5 (999996): Meeting Action Items -> Tasks (human-confirmed only;
 * AI proposals never execute) and Readiness/Handover -> As-Built ->
 * Warranty/DLP -> Lessons Learned, over the one Outbox with mandatory
 * settings-driven gates. A section of the Automation centre, not a new page.
 * OFF by default: an admin enables it and sets the task definition code.
 */
export function MeetingHandoverChainSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useChainSettings();
  const save = useSaveChainSettings();
  const drain = useChainDrain();
  const [localDraft, setLocalDraft] = useState<ChainSettings | null>(null);
  const [reason, setReason] = useState('');
  const draft = localDraft ?? q.data ?? null;
  if (!draft) return null;
  const ma = draft.meeting_actions;
  const hc = draft.handover_chain;
  const setMa = (patch: Partial<typeof ma>) =>
    setLocalDraft({ ...draft, meeting_actions: { ...ma, ...patch } });
  const setHc = (patch: Partial<typeof hc>) =>
    setLocalDraft({ ...draft, handover_chain: { ...hc, ...patch } });
  const check = (label: string, value: boolean, onChange: (v: boolean) => void, testid: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={value} data-testid={testid}
        onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
  const select = (label: string, value: string, options: string[],
    onChange: (v: string) => void, testid: string) => (
    <label className="text-sm">
      {label}
      <select className="input mt-1 w-full" data-testid={testid} value={value}
        onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  );
  const submit = () => {
    if (reason.trim().length < 3) { toast(t('automation.chain_reason')); return; }
    const cfg = { enabled: draft.enabled, meeting_actions: ma, handover_chain: hc };
    save.mutate({ ...cfg, reason: reason.trim() }, {
      onSuccess: (next) => { setLocalDraft(next); setReason(''); toast(t('automation.chain_saved')); },
      onError: (e) => toast(errText(e, t), 'err'),
    });
  };
  return (
    <section className="card space-y-3 p-4" data-testid="meeting-handover-chain">
      <h3 className="font-semibold">{t('automation.chain_title')}</h3>
      <p className="text-sm text-mute">{t('automation.chain_note')}</p>
      {draft.health && (
        <p className="text-xs text-mute" data-testid="chain-health">
          {t('automation.chain_health', draft.health)}
        </p>
      )}
      <div className="grid gap-2 md:grid-cols-2">
        {check(t('automation.chain_enabled'), draft.enabled,
          (v) => setLocalDraft({ ...draft, enabled: v }), 'chain-enabled')}
        {check(t('automation.chain_meeting_enabled'), ma.enabled,
          (v) => setMa({ enabled: v }), 'chain-meeting-enabled')}
        {check(t('automation.chain_on_confirm'), ma.create_task_on_confirm,
          (v) => setMa({ create_task_on_confirm: v }), 'chain-on-confirm')}
        {check(t('automation.chain_on_manual'), ma.create_task_on_manual_add,
          (v) => setMa({ create_task_on_manual_add: v }), 'chain-on-manual')}
        {check(t('automation.chain_register_meetings'), ma.register_meetings_enabled,
          (v) => setMa({ register_meetings_enabled: v }), 'chain-register-meetings')}
        {check(t('automation.chain_require_owner'), ma.require_owner,
          (v) => setMa({ require_owner: v }), 'chain-require-owner')}
        {check(t('automation.chain_require_due'), ma.require_due,
          (v) => setMa({ require_due: v }), 'chain-require-due')}
        {check(t('automation.chain_handover_enabled'), hc.enabled,
          (v) => setHc({ enabled: v }), 'chain-handover-enabled')}
        {check(t('automation.chain_gen_as_built'), hc.generate_as_built_on_handover_approved,
          (v) => setHc({ generate_as_built_on_handover_approved: v }), 'chain-gen-as-built')}
        {check(t('automation.chain_gen_warranty'), hc.generate_warranty_on_as_built_approved,
          (v) => setHc({ generate_warranty_on_as_built_approved: v }), 'chain-gen-warranty')}
        {check(t('automation.chain_gen_lessons'), hc.generate_lessons_on_warranty_approved,
          (v) => setHc({ generate_lessons_on_warranty_approved: v }), 'chain-gen-lessons')}
        {check(t('automation.chain_gate_handover'), hc.require_handover_complete_before_warranty,
          (v) => setHc({ require_handover_complete_before_warranty: v }), 'chain-gate-handover')}
        {check(t('automation.chain_gate_as_built'), hc.require_as_built_approved_before_warranty,
          (v) => setHc({ require_as_built_approved_before_warranty: v }), 'chain-gate-as-built')}
        {check(t('automation.chain_gate_lessons'), hc.require_lessons_before_dlp_close,
          (v) => setHc({ require_lessons_before_dlp_close: v }), 'chain-gate-lessons')}
        {check(t('automation.chain_lessons_approved'), hc.lessons_must_be_approved,
          (v) => setHc({ lessons_must_be_approved: v }), 'chain-lessons-approved')}
        {check(t('automation.chain_lessons_mandatory'), hc.lessons_mandatory,
          (v) => setHc({ lessons_mandatory: v }), 'chain-lessons-mandatory')}
        {check(t('automation.chain_block_critical_ncr'), hc.block_on_open_critical_ncr,
          (v) => setHc({ block_on_open_critical_ncr: v }), 'chain-block-critical-ncr')}
        {check(t('automation.chain_notify_owner'), ma.notify_owner,
          (v) => setMa({ notify_owner: v }), 'chain-notify-owner')}
        {check(t('automation.chain_notify_organizer'), ma.notify_organizer_on_escalation,
          (v) => setMa({ notify_organizer_on_escalation: v }), 'chain-notify-organizer')}
        {check(t('automation.chain_gen_lessons_close'), hc.generate_lessons_on_dlp_close,
          (v) => setHc({ generate_lessons_on_dlp_close: v }), 'chain-gen-lessons-close')}
        {check(t('automation.chain_handover_om'), hc.handover_requires_om_acceptance,
          (v) => setHc({ handover_requires_om_acceptance: v }), 'chain-handover-om')}
        {check(t('automation.chain_handover_hoto'), hc.handover_requires_hoto,
          (v) => setHc({ handover_requires_hoto: v }), 'chain-handover-hoto')}
      </div>
      <div className="grid gap-3 md:grid-cols-4">
        {select(t('automation.chain_missing_owner'), ma.missing_owner_policy,
          ['escalate', 'block'],
          (v) => setMa({ missing_owner_policy: v as typeof ma.missing_owner_policy }),
          'chain-missing-owner')}
        {select(t('automation.chain_missing_due'), ma.missing_due_policy,
          ['default', 'escalate', 'block'],
          (v) => setMa({ missing_due_policy: v as typeof ma.missing_due_policy }),
          'chain-missing-due')}
        {select(t('automation.chain_missing_site'), ma.missing_site_policy,
          ['escalate', 'block'],
          (v) => setMa({ missing_site_policy: v as typeof ma.missing_site_policy }),
          'chain-missing-site')}
        {select(t('automation.chain_warranty_basis'), hc.warranty_start_basis,
          ['PAC', 'Install', 'OnAir'],
          (v) => setHc({ warranty_start_basis: v as typeof hc.warranty_start_basis }),
          'chain-warranty-basis')}
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <label className="text-sm">
          {t('automation.chain_task_def')}
          <input className="input mt-1 w-full" data-testid="chain-task-def"
            value={ma.task_def_code ?? ''}
            onChange={(e) => setMa({ task_def_code: e.target.value.trim() || null })} />
        </label>
        <label className="text-sm">
          {t('automation.chain_default_due')}
          <input className="input mt-1 w-full" type="number" min={1} max={365}
            data-testid="chain-default-due" value={ma.default_due_days}
            onChange={(e) => setMa({ default_due_days: Number(e.target.value) || 7 })} />
        </label>
        <label className="text-sm">
          {t('automation.chain_warranty_months')}
          <input className="input mt-1 w-full" type="number" min={1} max={240}
            data-testid="chain-warranty-months" value={hc.warranty_months}
            onChange={(e) => setHc({ warranty_months: Number(e.target.value) || 12 })} />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-56 flex-1 text-sm">
          {t('automation.chain_reason')}
          <input className="input mt-1 w-full" data-testid="chain-reason" value={reason}
            onChange={(e) => setReason(e.target.value)} />
        </label>
        <button type="button" className="btn" data-testid="chain-save"
          disabled={save.isPending} onClick={submit}>
          {t('automation.chain_save')}
        </button>
        <button type="button" className="btn" data-testid="chain-drain"
          disabled={drain.isPending}
          onClick={() => drain.mutate(undefined, {
            onSuccess: () => toast(t('automation.chain_drained')),
            onError: (e) => toast(errText(e, t), 'err'),
          })}>
          {t('automation.chain_drain')}
        </button>
      </div>
    </section>
  );
}
