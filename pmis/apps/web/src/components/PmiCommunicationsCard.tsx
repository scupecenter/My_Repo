import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePmiCommunications, useSetPmiCommunications, type PmiCommunicationsState } from '@/api/settings';
import { QueryFallback } from '@/components/States';
import { InitiationDraftsPanel } from '@/components/InitiationDraftsPanel';

/**
 * Settings > Notifications: PMI/PRINCE2 communications & stakeholder
 * engagement (12112). Quadrant cadence, acknowledgement, fatigue cap and
 * escalation SLA over the one centralized notifications unit; Connect
 * thread, Ask context and mobile are switches, off by default.
 */
export function PmiCommunicationsCard() {
  const q = usePmiCommunications();
  if (!q.data) return <QueryFallback queries={[q]} testid="pmi-comm-loading" />;
  return <Card key={q.data.version} s={q.data} />;
}

function Card({ s }: { s: PmiCommunicationsState }) {
  const { i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const save = useSetPmiCommunications();
  const [d, setD] = useState({
    enabled: s.enabled, channels: s.channels, cadence_days: s.cadence_days,
    ack_required_quadrants: s.ack_required_quadrants,
    escalation_sla_hours: s.escalation_sla_hours,
    quiet_hours_respected: s.quiet_hours_respected,
    fatigue_cap_per_day: s.fatigue_cap_per_day,
    connect_thread_enabled: s.connect_thread_enabled,
    ask_context_enabled: s.ask_context_enabled, mobile_enabled: s.mobile_enabled,
    initiation: s.initiation ?? { enabled: true, plan_required: true, min_stakeholders: 1,
      require_stakeholder_owner: true, require_manage_closely_ack: true,
      ai_draft_enabled: false, notify_on_blocked: true },
  });
  const [reason, setReason] = useState('');
  const dirty = JSON.stringify(d) !== JSON.stringify({
    enabled: s.enabled, channels: s.channels, cadence_days: s.cadence_days,
    ack_required_quadrants: s.ack_required_quadrants, escalation_sla_hours: s.escalation_sla_hours,
    quiet_hours_respected: s.quiet_hours_respected, fatigue_cap_per_day: s.fatigue_cap_per_day,
    connect_thread_enabled: s.connect_thread_enabled, ask_context_enabled: s.ask_context_enabled,
    mobile_enabled: s.mobile_enabled,
    initiation: s.initiation ?? { enabled: true, plan_required: true, min_stakeholders: 1,
      require_stakeholder_owner: true, require_manage_closely_ack: true,
      ai_draft_enabled: false, notify_on_blocked: true },
  });
  return (
    <section className="card space-y-3 p-4" data-testid="pmi-communications">
      <h2 className="font-bold">{ar ? 'اتصالات وإشراك أصحاب المصلحة PMI/PRINCE2' : 'PMI/PRINCE2 communications & engagement'}</h2>
      <p className="text-sm text-mute">{ar
        ? 'وتيرة بحسب ربع التأثير/الاهتمام، إقرار، سقف إجهاد وتصعيد بعد المهلة، عبر وحدة الإشعارات المركزية الواحدة بلا تكرار رسالة.'
        : 'Quadrant cadence, acknowledgement, fatigue cap and SLA escalation through the one centralized notifications unit, never a duplicate message.'}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="pmi-comm-enabled" disabled={!s.can_edit} checked={d.enabled}
          onChange={(e) => setD({ ...d, enabled: e.target.checked })} />
        {ar ? 'مفعّل' : 'Enabled'}
      </label>
      {(['manage_closely', 'keep_satisfied', 'keep_informed', 'monitor'] as const).map((q) => (
        <label key={q} className="block text-sm">{q} ({ar ? 'أيام' : 'days'})
          <input type="number" className="input mt-1 block" data-testid={`pmi-comm-cadence-${q}`} min={1} max={365}
            disabled={!s.can_edit} value={d.cadence_days[q]}
            onChange={(e) => setD({ ...d, cadence_days: { ...d.cadence_days, [q]: Number(e.target.value) } })} />
        </label>
      ))}
      <label className="block text-sm">{ar ? 'سقف الإجهاد يوميًا' : 'Fatigue cap per day'}
        <input type="number" className="input mt-1 block" data-testid="pmi-comm-fatigue" min={1} max={1000}
          disabled={!s.can_edit} value={d.fatigue_cap_per_day}
          onChange={(e) => setD({ ...d, fatigue_cap_per_day: Number(e.target.value) })} />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="pmi-comm-connect" disabled={!s.can_edit} checked={d.connect_thread_enabled}
          onChange={(e) => setD({ ...d, connect_thread_enabled: e.target.checked })} />
        {ar ? 'خيط Connect' : 'Connect thread'}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="pmi-comm-ask" disabled={!s.can_edit} checked={d.ask_context_enabled}
          onChange={(e) => setD({ ...d, ask_context_enabled: e.target.checked })} />
        {ar ? 'سياق Ask' : 'Ask context'}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="pmi-comm-mobile" disabled={!s.can_edit} checked={d.mobile_enabled}
          onChange={(e) => setD({ ...d, mobile_enabled: e.target.checked })} />
        {ar ? 'الجوال' : 'Mobile'}
      </label>
      <div className="flex flex-wrap gap-3">
        {(['in_app', 'email', 'sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat'] as const).map((ch) => (
          <label key={ch} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`pmi-comm-channel-${ch}`} disabled={!s.can_edit}
              checked={d.channels.includes(ch)}
              onChange={(e) => setD({ ...d, channels: e.target.checked
                ? [...d.channels, ch] : d.channels.filter((x) => x !== ch) })} />
            {ch}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-3">
        {(['manage_closely', 'keep_satisfied', 'keep_informed', 'monitor'] as const).map((q) => (
          <label key={q} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`pmi-comm-ack-${q}`} disabled={!s.can_edit}
              checked={d.ack_required_quadrants.includes(q)}
              onChange={(e) => setD({ ...d, ack_required_quadrants: e.target.checked
                ? [...d.ack_required_quadrants, q] : d.ack_required_quadrants.filter((x) => x !== q) })} />
            {ar ? 'إقرار' : 'Ack'} {q}
          </label>
        ))}
      </div>
      <label className="block text-sm">{ar ? 'مهلة التصعيد (ساعات)' : 'Escalation SLA (hours)'}
        <input type="number" className="input mt-1 block" data-testid="pmi-comm-escalation" min={1} max={720}
          disabled={!s.can_edit} value={d.escalation_sla_hours}
          onChange={(e) => setD({ ...d, escalation_sla_hours: Number(e.target.value) })} />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="pmi-comm-quiet" disabled={!s.can_edit} checked={d.quiet_hours_respected}
          onChange={(e) => setD({ ...d, quiet_hours_respected: e.target.checked })} />
        {ar ? 'احترام ساعات الهدوء' : 'Respect quiet hours'}
      </label>
      <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="pmi-comm-initiation">
        <legend className="px-1 text-sm font-semibold">{ar ? 'خطة اتصالات تأسيس المشروع' : 'Initiation communications plan'}</legend>
        {(['enabled', 'plan_required', 'require_stakeholder_owner', 'require_manage_closely_ack',
          'ai_draft_enabled', 'notify_on_blocked'] as const).map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`pmi-comm-initiation-${k}`} disabled={!s.can_edit}
              checked={d.initiation[k]}
              onChange={(e) => setD({ ...d, initiation: { ...d.initiation, [k]: e.target.checked } })} />
            {k}
          </label>
        ))}
        <label className="block text-sm">{ar ? 'الحد الأدنى لأصحاب المصلحة' : 'Minimum stakeholders'}
          <input type="number" className="input mt-1 block" data-testid="pmi-comm-initiation-min" min={0} max={1000}
            disabled={!s.can_edit} value={d.initiation.min_stakeholders}
            onChange={(e) => setD({ ...d, initiation: { ...d.initiation, min_stakeholders: Number(e.target.value) } })} />
        </label>
      </fieldset>
      <label className="block text-sm">{ar ? 'السبب' : 'Reason'}
        <input className="input mt-1 block" data-testid="pmi-comm-reason" disabled={!s.can_edit} value={reason}
          onChange={(e) => setReason(e.target.value)} />
      </label>
      <button type="button" className="btn btn-primary" data-testid="pmi-comm-save"
        disabled={!s.can_edit || !dirty || reason.trim().length < 3 || save.isPending}
        onClick={() => save.mutate({ version: s.version, reason, ...d })}>
        {ar ? 'حفظ' : 'Save'}
      </button>
      <InitiationDraftsPanel endpoint="/notifications/initiation-communications/ai-drafts"
        testid="initiation-communications-drafts"
        titleAr="مسودات تأسيس الاتصالات المحفوظة" titleEn="Saved initiation communications AI drafts" />
    </section>
  );
}
