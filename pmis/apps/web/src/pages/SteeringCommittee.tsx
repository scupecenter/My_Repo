import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSteeringCommittee, useSteeringOps, type SteeringSubmission } from '@/api/steeringCommittee';
import { errText } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const VOTING = ['chair', 'vice_chair', 'member'];
/**
 * Steering committee (item 11): the unified screen. Inbox of submissions from
 * Business Case onward (Charter, plans, reports, risks, changes, PMBOK/PRINCE2
 * gates, documents) pinned by version + fingerprint; members with roles, term,
 * alternate, delegation and conflict-of-interest declaration; live quorum and
 * voting; approve / reject / advice / defer / approve-with-conditions; signed
 * decision and minutes bound to the evidence-pack fingerprint; conditions and
 * tasks with owners, due dates and follow-up until closure.
 */
export function SteeringCommittee() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const L = (en: string, arText: string) => (ar ? arText : en);
  const toast = useToast();
  const deepLink = typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search).get('submission') : null;
  const q = useSteeringCommittee(deepLink);
  const ops = useSteeringOps();
  const [selId, setSelId] = useState<string | null>(
    () => new URLSearchParams(window.location.search).get('submission'));
  const [reason, setReason] = useState('');
  const [rationale, setRationale] = useState('');
  const [minutes, setMinutes] = useState('');
  const [condition, setCondition] = useState('');
  const [conditionOwner, setConditionOwner] = useState('');
  const [coi, setCoi] = useState(false);
  const [meetingStarts, setMeetingStarts] = useState('');
  const [meetingProvider, setMeetingProvider] = useState('none');
  const [meetingJoinUrl, setMeetingJoinUrl] = useState('');
  const [meetingLocation, setMeetingLocation] = useState('');
  const [alertChannels, setAlertChannels] = useState<string[] | null>(null);
  const [alertEvents, setAlertEvents] = useState<string[] | null>(null);
  const d = q.data;
  const sel: SteeringSubmission | undefined = useMemo(
    () => d?.submissions.find((s) => s.id === selId) ?? d?.submissions[0], [d, selId]);
  if (!d) return (
    <div data-testid="page-steering-committee">
      <PageHeader title={L('Steering Committee', 'اللجنة العليا')} subtitle={L('Highest approval authority, two-way', 'أعلى صلاحية اعتماد، باتجاهين')} />
      <QueryFallback queries={[q]} testid="steering-committee-loading" />
    </div>);
  const committee = d.committees.find((c) => c.id === sel?.committee_id) ?? d.committees[0];
  const cfg = (committee?.settings ?? d.settings) as Record<string, unknown>;
  const seats = (committee?.members ?? []).filter((m) => VOTING.includes(m.role) && m.status === 'active' && !m.expired);
  const represented = sel?.tally?.represented ?? (sel?.votes ?? []).filter((v) => v.choice !== 'recuse').length;
  const needed = sel?.tally?.needed
    ?? Math.max(Number(cfg.quorum_min ?? 2), Math.ceil(seats.length * Number(cfg.quorum_pct ?? 50) / 100));
  const run = async (p: Promise<unknown>, ok: string) => {
    try { await p; toast(ok); } catch (e) { toast(errText(e, t)); }
  };
  const needReason = () => {
    if (reason.trim().length < 3) { toast(L('A reason of at least 3 characters is required.', 'يلزم سبب من 3 أحرف على الأقل.')); return false; }
    return true;
  };
  return (
    <div data-testid="page-steering-committee" className="space-y-4">
      <PageHeader title={L('Steering Committee', 'اللجنة العليا')}
        subtitle={L('Inbox, evidence versions and fingerprints, live quorum, signed decision and minutes, conditions and follow-up.',
          'صندوق وارد، نسخ الأدلة وبصماتها، نصاب حي، قرار ومحضر موقعان، شروط ومتابعة.')} />
      <div className="flex flex-wrap gap-2" data-testid="steering-summary">
        <span className="chip">{L('Committees', 'اللجان')}: {d.committees.length}</span>
        <span className="chip">{L('Inbox', 'الوارد')}: {d.submissions.filter((s) => s.stage !== 'decided').length}</span>
        <span className="chip">{L('Quorum', 'النصاب')}: {represented}/{needed} ({L('seats', 'مقاعد')} {seats.length})</span>
        <span className="chip">{represented >= needed ? L('Quorum met', 'النصاب مكتمل') : L('Quorum not met', 'النصاب غير مكتمل')}</span>
        <button type="button" className="btn" data-testid="steering-tick"
          onClick={() => void run(ops.tick.mutateAsync(), L('Follow-up tick done.', 'تمت متابعة الاستحقاقات.'))}>
          {L('Run reminders / escalation', 'تشغيل التذكير والتصعيد')}
        </button>
      </div>

      <section className="card p-4" data-testid="steering-members">
        <h2 className="font-semibold">{committee ? (ar && committee.name_ar ? committee.name_ar : committee.name_en) : L('No committee yet', 'لا لجنة بعد')}</h2>
        {!committee && <EmptyState title={L('Create the committee through the API settings door (chair, members, sponsor, PMO secretary, presenter, observers).',
          'أنشئ اللجنة من باب الإعدادات (رئيس، أعضاء، راعٍ، أمانة PMO، مقدم، مراقبون).')} />}
        <ul className="mt-2 space-y-1 text-sm">
          {(committee?.members ?? []).map((m) => (
            <li key={m.user_id} data-testid={`steering-member-${m.user_id}`}>
              <span className="font-semibold">{m.display_name}</span> — {m.role}
              {' · '}{L('term', 'المدة')} {m.term_start}{m.term_end ? ` → ${m.term_end}` : ''}
              {m.expired && <span className="chip">{L('membership expired — cannot vote', 'انتهت العضوية — لا تصويت')}</span>}
              {m.alternate_user_id && <span> · {L('alternate set', 'بديل معيّن')}</span>}
              {m.delegate_user_id && <span> · {L('delegated', 'مفوَّض')} {m.delegate_from} → {m.delegate_to}</span>}
              <span> · {m.coi_declared_at ? L('conflict of interest declared', 'تعارض المصالح مُفصح') : L('no conflict declaration yet', 'لا إفصاح تعارض بعد')}</span>
            </li>))}
        </ul>
        <p className="mt-2 text-xs text-mute">
          {L('Settings (per committee/project/party/decision kind): quorum', 'الإعدادات (لكل لجنة/مشروع/جهة/نوع قرار): نصاب')} {String(cfg.quorum_pct ?? 50)}%
          {' · '}{L('min', 'حد أدنى')} {String(cfg.quorum_min ?? 2)}
          {' · '}PMO {cfg.require_pmo_review ? L('review required', 'مراجعة إلزامية') : L('review optional', 'مراجعة اختيارية')}
          {' · '}{L('sponsor review', 'مراجعة الراعي')} {cfg.require_sponsor_review ? L('required', 'إلزامية') : L('optional', 'اختيارية')}
          {' · '}{L('delegation', 'التفويض')} {cfg.allow_delegation ? L('on', 'مفعّل') : L('off', 'معطّل')}
          {' · '}{L('alternate', 'البديل')} {cfg.allow_alternate ? L('on', 'مفعّل') : L('off', 'معطّل')}
        </p>
      </section>

      <section className="card p-4" data-testid="steering-inbox">
        <h2 className="font-semibold">{L('Inbox', 'صندوق الوارد')}</h2>
        {!d.submissions.length && <EmptyState title={L('No submissions yet. Business cases, charters, plans, reports, risks, changes and gates arrive here with pinned evidence.',
          'لا وارد بعد. تصل هنا دراسات الجدوى والمواثيق والخطط والتقارير والمخاطر والتغييرات والبوابات بأدلة مثبتة النسخة والبصمة.')} />}
        <ul className="mt-2 space-y-1 text-sm">
          {d.submissions.map((s) => (
            <li key={s.id}>
              <button type="button" className="btn" data-testid={`steering-submission-${s.id}`} onClick={() => setSelId(s.id)}>
                {s.title}
              </button>
              <span> {s.kind} · {s.stage}{s.project_code ? ` · ${s.project_code}` : ''}{s.due_at ? ` · ${L('due', 'الاستحقاق')} ${s.due_at.slice(0, 10)}` : ''}</span>
            </li>))}
        </ul>
      </section>

      {sel && (
        <section className="card space-y-3 p-4" data-testid="steering-detail">
          <h2 className="font-semibold">{sel.title}</h2>
          <p className="text-sm">{sel.summary}</p>
          {sel.approval_stamp && (
            <p className="chip" data-testid="steering-approval-stamp">
              {sel.approval_stamp.outcome.startsWith('approved')
                ? L('Approved by the Steering Committee', 'معتمد من اللجنة العليا')
                : `${L('Steering Committee decision', 'قرار اللجنة العليا')}: ${sel.approval_stamp.outcome}`}
              {sel.approval_stamp.signed_at ? ` · ${sel.approval_stamp.signed_at.slice(0, 10)}` : ''}
              {' · '}{sel.approval_stamp.pack_still_valid
                ? L('on the exact document version shown', 'على نسخة الوثيقة المعروضة نفسها')
                : L('document changed since approval', 'تغيرت الوثيقة بعد الاعتماد')}
            </p>)}
          <div className="flex flex-wrap gap-2 text-xs" data-testid="steering-levels">
            {sel.levels.map((lv) => <span key={lv.level} className="chip">{lv.level}: {lv.state}</span>)}
          </div>
          <dl className="grid gap-2 text-sm md:grid-cols-2" data-testid="steering-brief">
            <div><dt className="font-semibold">{L('Deviation summary', 'ملخص الانحراف')}</dt><dd>{sel.deviation_summary || '—'}</dd></div>
            <div><dt className="font-semibold">{L('Risks', 'المخاطر')}</dt><dd>{sel.risks_summary || '—'}</dd></div>
            <div><dt className="font-semibold">{L('Options', 'الخيارات')}</dt><dd>{sel.options_summary || '—'}</dd></div>
            <div><dt className="font-semibold">{L('Recommendation', 'التوصية')}</dt><dd>{sel.recommendation || '—'}</dd></div>
          </dl>
          {sel.exceeds_pmo_delegation && <p className="text-xs text-mute">
            {L('Raised because it exceeds PMO delegation', 'رُفع لتجاوزه تفويض PMO')}: {sel.delegation_basis}</p>}
          {sel.deficiencies.length > 0 && <p className="text-sm" data-testid="steering-deficiencies">
            {L('Deficiencies returned before voting', 'نواقص أُعيدت قبل التصويت')}: {sel.deficiencies.join(', ')}</p>}
          {sel.delegation_calc && <p className="text-xs text-mute" data-testid="steering-delegation-calc">
            {L('Delegation (computed)', 'التفويض (محسوب)')}: {String(sel.delegation_calc.basis ?? '')}
            {sel.delegation_calc.schedule_over_days != null
              ? ` · ${L('over by', 'تجاوز بمقدار')} ${String(sel.delegation_calc.schedule_over_days)} ${L('days', 'يوم')}` : ''}
          </p>}
          {sel.effect_status && sel.effect_status !== 'none' && (
            <p className="chip" data-testid="steering-effect-status">
              {L('Effect', 'الأثر')}: {sel.effect_status}
              {sel.effect_status === 'effect_delivery_failed' && (
                <button type="button" className="btn ms-2" data-testid="steering-effect-retry"
                  onClick={() => needReason() && void run(ops.retryEffects.mutateAsync({ id: sel.id, body: { reason } }),
                    L('Effect retry requested.', 'طُلبت إعادة إيصال الأثر.'))}>
                  {L('Retry delivery', 'إعادة الإيصال')}
                </button>)}
            </p>)}
          {(sel.effects ?? []).length > 0 && (
            <ul className="text-xs text-mute" data-testid="steering-effects">
              {(sel.effects ?? []).map((ef) => (
                <li key={ef.id}>{ef.effect_kind}: {ef.status}
                  {ef.attempts > 0 ? ` · ${L('attempts', 'محاولات')} ${ef.attempts}` : ''}
                  {ef.last_error ? ` · ${ef.last_error}` : ''}
                  {ef.next_retry_at ? ` · ${L('next retry', 'الإعادة التالية')} ${ef.next_retry_at.slice(0, 16)}` : ''}
                </li>))}
            </ul>)}
          {sel.settings_sources && (
            <p className="text-xs text-mute" data-testid="steering-settings-sources">
              {L('Settings sources', 'مصادر الإعدادات')}: {Object.entries(sel.settings_sources)
                .slice(0, 8).map(([k, v]) => `${k}=${v.layer}`).join(' · ')}
            </p>)}
          {(sel.notifications ?? []).length > 0 && (
            <p className="text-xs text-mute" data-testid="steering-delivery">
              {L('Delivery', 'التسليم')}: {(sel.notifications ?? [])
                .map((n) => `${n.channel}:${n.status}`).filter((v, i, arr) => arr.indexOf(v) === i).join(' · ')}
            </p>)}
          <p className="text-xs text-mute">{L('Evidence pack fingerprint', 'بصمة حزمة الأدلة')}: {sel.evidence_pack_sha256}</p>
          <table className="w-full text-sm" data-testid="steering-evidence">
            <thead><tr className="border-b border-line text-start">
              <th className="p-2 text-start">{L('Evidence', 'الدليل')}</th><th className="p-2 text-start">{L('Version', 'النسخة')}</th>
              <th className="p-2 text-start">{L('Fingerprint', 'البصمة')}</th><th className="p-2 text-start">{L('Status', 'الحالة')}</th>
            </tr></thead>
            <tbody>{sel.evidence.map((e) => (
              <tr key={e.id} className="border-b border-line">
                <td className="p-2">{e.kind} · {e.title || e.ref}<p className="text-xs text-mute">{e.ref}</p></td>
                <td className="p-2">{e.version_label}</td>
                <td className="p-2 text-xs">{e.sha256.slice(0, 16)}…</td>
                <td className="p-2">{e.status}</td>
              </tr>))}</tbody>
          </table>

          <div data-testid="steering-votes">
            <h3 className="font-semibold">{L('Votes and quorum', 'التصويت والنصاب')} — {represented}/{needed}</h3>
            <ul className="text-sm">{sel.votes.map((v) => (
              <li key={v.seat_user_id}>{v.choice} · {v.via}{v.coi_declared ? ` · ${L('conflict declared', 'أفصح عن التعارض')}` : ''}{v.note ? ` · ${v.note}` : ''}</li>))}
            </ul>
          </div>

          <div className="space-y-2 border-t border-line pt-2" data-testid="steering-connect-bridge">
            <h3 className="font-semibold">{L('Connect bridge — optional formal meeting', 'جسر Connect — اجتماع رسمي اختياري')}</h3>
            <p className="text-xs text-mute">
              {L('Voting and deciding never require a meeting. Minutes are evidence only, never approval. The decision event exits to the external framework channels as alert and link only; activate a destination/channel in outbound settings and it flows automatically, once per destination.',
                 'التصويت والقرار لا يتطلبان اجتماعًا أبدًا. المحضر دليل فقط، لا اعتماد. حدث القرار يخرج لقنوات الإطار الخارجية تنبيهًا ورابطًا فقط؛ فعّل وجهة/قناة في إعدادات الصادر فيسري تلقائيًا مرة واحدة لكل وجهة.')}
            </p>
            {sel.connect_bridge?.meeting ? (
              <p className="text-sm" data-testid="steering-connect-meeting">
                <a className="underline" href={sel.connect_bridge.meeting.link}>
                  {sel.connect_bridge.meeting.title}</a>
                {' · '}{sel.connect_bridge.meeting.starts_at.slice(0, 16)}
                {' · '}{sel.connect_bridge.meeting.provider}
                {' · '}{sel.connect_bridge.meeting.status}
                {' · '}{L('round', 'جولة')} {sel.connect_bridge.meeting.round}
                {' · '}{L('participants', 'مشاركون')} {sel.connect_bridge.meeting.participants}
                {sel.connect_bridge.meeting.join_url && (
                  <> {' · '}<a className="underline" href={sel.connect_bridge.meeting.join_url}>{L('Join', 'انضمام')}</a></>)}
                <span className="block text-xs text-mute">
                  {sel.connect_bridge.meeting.pack_still_current
                    ? L('Linked on the current evidence pack.', 'مرتبط بحزمة الأدلة الحالية.')
                    : L('Evidence pack changed since the meeting was linked.', 'تغيرت حزمة الأدلة منذ ربط الاجتماع.')}
                  {sel.connect_bridge.meeting.minutes_sha256
                    ? ` ${L('Minutes evidence fingerprint', 'بصمة محضر الدليل')}: ${sel.connect_bridge.meeting.minutes_sha256.slice(0, 16)}…`
                    : ` ${L('No minutes captured yet (evidence only when written).', 'لا محضر ملتقط بعد (دليل فقط عند كتابته).')}`}
                </span>
              </p>
            ) : (
              <p className="text-sm" data-testid="steering-connect-no-meeting">
                {L('No formal meeting linked to this quorum round — voting proceeds without one.',
                   'لا اجتماع رسمي مرتبط بجولة النصاب هذه — التصويت يسري بدونه.')}
              </p>
            )}
            {sel.stage === 'committee' && (
              <div className="flex flex-wrap items-end gap-2" data-testid="steering-connect-schedule">
                <label className="text-sm">{L('Meeting start', 'بدء الاجتماع')}
                  <input type="datetime-local" className="input mt-1" value={meetingStarts}
                    onChange={(e) => setMeetingStarts(e.target.value)} data-testid="steering-meeting-starts" />
                </label>
                <label className="text-sm">{L('Provider', 'المزود')}
                  <select className="input mt-1" value={meetingProvider}
                    onChange={(e) => setMeetingProvider(e.target.value)} data-testid="steering-meeting-provider">
                    {['none', 'zoom', 'google_meet', 'teams', 'other'].map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>
                </label>
                <input className="input" placeholder={L('Join link (https)', 'رابط الانضمام (https)')} value={meetingJoinUrl}
                  onChange={(e) => setMeetingJoinUrl(e.target.value)} data-testid="steering-meeting-join-url" />
                <input className="input" placeholder={L('Location', 'المكان')} value={meetingLocation}
                  onChange={(e) => setMeetingLocation(e.target.value)} data-testid="steering-meeting-location" />
                <button type="button" className="btn" data-testid="steering-meeting-schedule"
                  onClick={() => needReason() && meetingStarts && void run(ops.scheduleMeeting.mutateAsync({
                    id: sel.id, body: { reason, starts_at: new Date(meetingStarts).toISOString(),
                      provider: meetingProvider, join_url: meetingJoinUrl.trim() || null,
                      location: meetingLocation.trim() || null,
                      replace: Boolean(sel.connect_bridge?.meeting) },
                  }), L('Formal Connect meeting linked to this quorum round.', 'رُبط اجتماع Connect الرسمي بجولة النصاب هذه.'))}>
                  {sel.connect_bridge?.meeting
                    ? L('Replace formal meeting', 'استبدال الاجتماع الرسمي')
                    : L('Schedule formal meeting', 'جدولة اجتماع رسمي')}
                </button>
                {sel.connect_bridge?.meeting && (
                  <button type="button" className="btn" data-testid="steering-minutes-capture"
                    onClick={() => needReason() && void run(ops.captureMinutes.mutateAsync(
                      { id: sel.id, body: { reason } }),
                      L('Minutes captured as evidence only.', 'التُقط المحضر دليلًا فقط.'))}>
                    {L('Capture minutes as evidence', 'التقاط المحضر كدليل')}
                  </button>)}
              </div>)}
            {committee && (() => {
              const bridgeCfg = ((cfg.connect_bridge ?? {}) as Record<string, unknown>);
              const channels = alertChannels ?? (Array.isArray(bridgeCfg.alert_channels)
                ? bridgeCfg.alert_channels as string[]
                : ['webhook', 'email', 'chat', 'whatsapp', 'sms', 'telegram', 'custom']);
              const events = alertEvents ?? (Array.isArray(bridgeCfg.alert_events)
                ? bridgeCfg.alert_events as string[]
                : ['steering_decision', 'steering_decision_suspended']);
              const toggle = (list: string[], set: (v: string[]) => void, v: string) =>
                set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
              return (
                <div className="space-y-1" data-testid="steering-bridge-settings">
                  <p className="text-xs font-semibold">
                    {L('Admin: decision alert channels and events (activation in outbound settings)',
                       'المشرف: قنوات وأحداث تنبيه القرار (التفعيل في إعدادات الصادر)')}
                  </p>
                  <div className="flex flex-wrap gap-2 text-xs">
                    {['webhook', 'email', 'chat', 'whatsapp', 'sms', 'telegram', 'custom'].map((c) => (
                      <label key={c} className="flex items-center gap-1">
                        <input type="checkbox" checked={channels.includes(c)}
                          onChange={() => toggle(channels, setAlertChannels, c)}
                          data-testid={`steering-alert-channel-${c}`} />{c}
                      </label>))}
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs">
                    {['steering_decision', 'steering_decision_suspended'].map((e) => (
                      <label key={e} className="flex items-center gap-1">
                        <input type="checkbox" checked={events.includes(e)}
                          onChange={() => toggle(events, setAlertEvents, e)}
                          data-testid={`steering-alert-event-${e}`} />{e}
                      </label>))}
                    <button type="button" className="btn" data-testid="steering-bridge-settings-save"
                      onClick={() => needReason() && void run(ops.saveSettings.mutateAsync({
                        committee_id: committee.id, reason,
                        config: { connect_bridge: { alert_channels: channels, alert_events: events } },
                      }), L('Bridge alert settings saved.', 'حُفظت إعدادات تنبيه الجسر.'))}>
                      {L('Save alert settings', 'حفظ إعدادات التنبيه')}
                    </button>
                  </div>
                </div>);
            })()}
            {(sel.connect_bridge?.decision_alerts ?? []).length > 0 && (
              <ul className="text-xs text-mute" data-testid="steering-decision-alerts">
                {sel.connect_bridge.decision_alerts.map((al) => (
                  <li key={`${al.decision_id}-${al.event_kind}`}>
                    {L('Decision alert', 'تنبيه القرار')}: {al.outcome} · {al.status}
                    {' · '}{L('framework deliveries', 'تسليمات الإطار')} {al.deliveries}
                    {al.last_error ? ` · ${al.last_error}` : ''}
                  </li>))}
              </ul>)}
          </div>

          <label className="block text-sm">{L('Reason (required for every act)', 'السبب (إلزامي لكل إجراء)')}
            <input className="input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="steering-reason" />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={coi} onChange={(e) => setCoi(e.target.checked)} data-testid="steering-coi" />
            {L('I declare my conflict-of-interest position for this submission.', 'أفصح عن موقفي من تعارض المصالح في هذا الوارد.')}
          </label>

          {(sel.stage === 'pmo_review' || sel.stage === 'sponsor_review') && (
            <div className="flex flex-wrap gap-2" data-testid="steering-review">
              {(['pass', 'return', 'advice'] as const).map((o) => (
                <button key={o} type="button" className="btn" data-testid={`steering-review-${o}`}
                  onClick={() => needReason() && void run(ops.review.mutateAsync({ id: sel.id, body: { reason, outcome: o, note: rationale } }), L('Review recorded.', 'سُجلت المراجعة.'))}>
                  {o === 'pass' ? L('Pass to next level', 'تمرير للمستوى التالي') : o === 'return' ? L('Return to presenter', 'إعادة للمقدم') : L('Advice', 'نصح')}
                </button>))}
            </div>)}

          {sel.stage === 'committee' && (
            <>
              <div className="flex flex-wrap gap-2" data-testid="steering-vote">
                {(['approve', 'reject', 'advice', 'abstain', 'recuse'] as const).map((c) => (
                  <button key={c} type="button" className="btn" data-testid={`steering-vote-${c}`}
                    onClick={() => needReason() && void run(ops.vote.mutateAsync({ id: sel.id, body: { reason, choice: c, coi_declared: coi, note: '' } }), L('Vote cast.', 'سُجل التصويت.'))}>
                    {c}
                  </button>))}
              </div>
              <label className="block text-sm">{L('Decision rationale', 'حيثيات القرار')}
                <textarea className="input mt-1 w-full" value={rationale} onChange={(e) => setRationale(e.target.value)} data-testid="steering-rationale" />
              </label>
              <label className="block text-sm">{L('Minutes (signed with the decision)', 'المحضر (يُوقع مع القرار)')}
                <textarea className="input mt-1 w-full" value={minutes} onChange={(e) => setMinutes(e.target.value)} data-testid="steering-minutes" />
              </label>
              <div className="flex flex-wrap gap-2">
                <input className="input" placeholder={L('Condition / task title', 'عنوان الشرط / المهمة')} value={condition}
                  onChange={(e) => setCondition(e.target.value)} data-testid="steering-condition" />
                <input className="input" placeholder={L('Condition owner user id', 'معرف مالك الشرط')} value={conditionOwner}
                  onChange={(e) => setConditionOwner(e.target.value)} data-testid="steering-condition-owner" />
              </div>
              <div className="flex flex-wrap gap-2" data-testid="steering-decide">
                {(['approved', 'approved_with_conditions', 'rejected', 'returned', 'advice', 'deferred'] as const).map((o) => (
                  <button key={o} type="button" className="btn" data-testid={`steering-decide-${o}`}
                    onClick={() => needReason() && void run(ops.decide.mutateAsync({ id: sel.id, body: {
                      reason, outcome: o, rationale, minutes_text: minutes,
                      actions: condition.trim() && conditionOwner.trim()
                        ? [{ kind: 'condition', title: condition, owner_id: conditionOwner }] : [],
                    } }), L('Decision signed and recorded.', 'وُقع القرار وسُجل.'))}>
                    {o}
                  </button>))}
              </div>
            </>)}

          <div data-testid="steering-decisions">
            <h3 className="font-semibold">{L('Decisions, conditions and follow-up', 'القرارات والشروط والمتابعة')}</h3>
            {sel.decisions.map((dec) => (
              <div key={dec.id} className="mt-2 border-t border-line pt-2 text-sm">
                <p><span className="chip">{dec.outcome}</span> <span className="chip">{dec.status}</span>
                  {' '}{dec.rationale}</p>
                <p className="text-xs text-mute">
                  {L('Decision fingerprint', 'بصمة القرار')}: {dec.decision_sha256.slice(0, 16)}…
                  {' · '}{L('evidence pack', 'حزمة الأدلة')}: {dec.evidence_pack_sha256.slice(0, 16)}…
                  {' · '}{dec.pack_still_valid ? L('pack still valid', 'الحزمة ما تزال صالحة') : L('pack changed — decision does not inherit', 'تغيرت الحزمة — القرار لا يرثها')}
                  {dec.signed_at ? ` · ${L('signed', 'موقع')} ${dec.signed_at.slice(0, 10)}` : ''}
                  {dec.minutes_signed_at ? ` · ${L('minutes signed', 'المحضر موقع')} ${dec.minutes_signed_at.slice(0, 10)}` : ''}
                </p>
                <ul className="mt-1 space-y-1">
                  {dec.actions.map((a) => (
                    <li key={a.id} data-testid={`steering-action-${a.id}`}>
                      {a.kind}: {a.title} · {a.status} · {L('due', 'الاستحقاق')} {a.due_at.slice(0, 10)}
                      {a.escalation_level > 0 && <span className="chip">{L('escalated', 'مصعّد')} {a.escalation_level}</span>}
                      {a.status !== 'closed' && a.status !== 'done' && (
                        <button type="button" className="btn ms-2" data-testid={`steering-close-${a.id}`}
                          onClick={() => needReason() && void run(ops.closeAction.mutateAsync({ id: a.id, body: { reason, evidence_note: rationale || reason } }), L('Action closed.', 'أُغلق الإجراء.'))}>
                          {L('Close with evidence', 'إغلاق بدليل')}
                        </button>)}
                    </li>))}
                </ul>
              </div>))}
          </div>

          <div className="flex flex-wrap gap-2" data-testid="steering-ack-respond">
            <button type="button" className="btn" data-testid="steering-acknowledge"
              onClick={() => needReason() && void run(ops.acknowledge.mutateAsync({ id: sel.id, body: { reason } }), L('Receipt acknowledged.', 'أُكد الاطلاع.'))}>
              {L('Acknowledge receipt', 'تأكيد الاطلاع')}
            </button>
            {(['opinion', 'recommendation', 'notification', 'info_request'] as const).map((k) => (
              <button key={k} type="button" className="btn" data-testid={`steering-respond-${k}`}
                onClick={() => needReason() && void run(ops.respond.mutateAsync({ id: sel.id, body: { reason, kind: k, note: rationale || reason } }), L('Response registered (not a vote).', 'سُجل الرد (ليس تصويتًا).'))}>
                {k}
              </button>))}
            <button type="button" className="btn" data-testid="steering-escalate"
              onClick={() => needReason() && void run(ops.escalate.mutateAsync({ id: sel.id, body: { reason } }), L('Escalated again through PMO.', 'صُعّد مجددًا عبر PMO.'))}>
              {L('Escalate again (out of delegation)', 'تصعيد مجدد (خارج التفويض)')}
            </button>
          </div>
          <p className="text-xs text-mute">
            {sel.voting_deadline ? `${L('Voting deadline', 'مهلة التصويت')}: ${sel.voting_deadline.slice(0, 16)} · ` : ''}
            {sel.gate_ref ? `${L('Gate', 'البوابة')}: ${sel.gate_ref} · ` : ''}
            {sel.baseline_ref ? `${L('Baseline', 'خط الأساس')}: ${sel.baseline_ref} · ` : ''}
            {sel.previous_baseline_ref ? `${L('Previous baseline preserved', 'خط الأساس السابق محفوظ')}: ${sel.previous_baseline_ref} · ` : ''}
            {sel.acknowledgements.length ? `${L('Acknowledged by', 'أكد الاطلاع')}: ${sel.acknowledgements.map((a) => a.level).join(', ')}` : ''}
          </p>
          {sel.responses.length > 0 && <ul className="text-sm" data-testid="steering-responses">
            {sel.responses.map((r, i) => <li key={i}>{r.kind}: {r.note}</li>)}
          </ul>}
          <div data-testid="steering-history">
            <h3 className="font-semibold">{L('History', 'التاريخ')}</h3>
            <ul className="text-xs text-mute">
              {sel.reviews.map((r, i) => <li key={`r${i}`}>{r.level}: {r.outcome} — {r.note}</li>)}
              {sel.events.map((e, i) => <li key={`e${i}`}>{e.created_at.slice(0, 16)} · {e.event}</li>)}
            </ul>
          </div>
        </section>)}
    </div>
  );
}
