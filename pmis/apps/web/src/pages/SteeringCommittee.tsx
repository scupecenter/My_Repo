import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSteeringCommittee, useSteeringOps, useSteeringUnification, type SteeringActivationTest, type SteeringCommitteeClear, type SteeringSubmission } from '@/api/steeringCommittee';
import { errText } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';
import { useSaveSettingValue, useSettingsRegistry } from '@/api/settingsRegistry';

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
  // Unification (wave 5a): steering_* is the one reference for committees and
  // decisions; every switch and the default committee are set from this
  // screen, with linked/total per legacy source and a backfill door.
  const uniQ = useSteeringUnification();
  const [uniDraft, setUniDraft] = useState<null | Record<string, unknown>>(null);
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
  // Activation-only setup (Ahmed 2026-12-19): the committee, its members and
  // its settings are entered and activated here, never through the API door.
  type MemberDraft = { user_id: string; role: string; term_start: string; term_end: string;
    alternate_user_id: string; delegate_user_id: string; delegate_from: string; delegate_to: string; coi: boolean };
  const [setup, setSetup] = useState<null | { code: string; name_en: string; name_ar: string;
    scope_kind: string; project_code: string; party_key: string; enabled: boolean; members: MemberDraft[] }>(null);
  const [cfgDraft, setCfgDraft] = useState<null | Record<string, unknown>>(null);
  const [alertEvents, setAlertEvents] = useState<string[] | null>(null);
  // Real activation-test result (ok=false and its reasons shown as returned)
  // and the committee-clear outcome; neither is replaced by a success toast.
  const [activationResult, setActivationResult] = useState<SteeringActivationTest | null>(null);
  const [clearResult, setClearResult] = useState<SteeringCommitteeClear | null>(null);
  // Inbox intake (PMO40): the presenter/PMO raises a file to the committee
  // from this screen; the existing submit door computes delegation routing,
  // notifies the next level with a link and auto-triages completeness.
  // O&M governance (999720/999990): one OFF-by-default activation switch
  // (om.governance) and one door (POST /steering-committee/om-proposals ->
  // steering_route_proposal). PAC/FAC custody decisions, DLP, retention,
  // capex, award and waiver enter steering_* only; no parallel table.
  const registryQ = useSettingsRegistry();
  const saveSetting = useSaveSettingValue();
  const omGov = registryQ.data?.items.find((i) => i.key === 'om.governance');
  const omEnabled = Boolean((omGov?.current_value as { enabled?: boolean } | null)?.enabled);
  const [om, setOm] = useState({ kind: 'pac', project_id: '', title: '', amount: '',
    currency: '', schedule_delta_days: '', contract_id: '' });
  const [raise, setRaise] = useState({ committee_id: '', kind: 'change', title: '',
    project_code: '', party_key: '', deviation_summary: '', risks_summary: '',
    options_summary: '', recommendation: '', amount: '', currency: '',
    schedule_delta_days: '', exceeds: false, delegation_basis: '',
    evidence_kind: 'document', evidence_ref: '', evidence_version: '', evidence_text: '' });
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
      {d.project_board?.enabled && (
        <section className="card p-4" data-testid="project-board">
          <h2>{L('Project Board', 'مجلس المشروع')}</h2>
          <span className="chip" data-testid="project-board-badge">
            {L('Pending board submissions', 'ملفات المجلس المعلقة')}: {d.project_board.command_center_badge}
          </span>
          <span className="chip">{L('Escalation policy', 'سياسة التصعيد')}: {d.project_board.default_escalation_policy}</span>
          {d.project_board.boards.map((b) => (
            <div key={b.id} data-testid={`project-board-${b.code}`}>
              <strong>{ar && b.name_ar ? b.name_ar : b.name_en}</strong>
              <span> {L('Project', 'المشروع')}: {b.project_code ?? b.project_id ?? '-'}</span>
              <span> {L('Pending', 'المعلق')}: {b.pending_submissions}</span>
              <ul>
                {['executive', 'senior_user', 'senior_supplier', 'pmo_secretary'].map((seat) => (
                  <li key={seat}>{t(`projectBoard.seat_${seat}`, seat)}: {b.seats.filter((x) => x.role === seat).length}</li>
                ))}
              </ul>
            </div>
          ))}
          <p>{ar ? d.project_board.copilot_template.prompt_ar : d.project_board.copilot_template.prompt_en}</p>
        </section>)}
      <div className="flex flex-wrap gap-2" data-testid="steering-summary">
        <span className="chip">{L('Committees', 'اللجان')}: {d.committees.length}</span>
        <span className="chip">{L('Inbox', 'الوارد')}: {d.submissions.filter((s) => s.stage !== 'decided').length}</span>
        <span className="chip">{L('Quorum', 'النصاب')}: {represented}/{needed} ({L('seats', 'مقاعد')} {seats.length})</span>
        <span className="chip">{represented >= needed ? L('Quorum met', 'النصاب مكتمل') : L('Quorum not met', 'النصاب غير مكتمل')}</span>
        <button type="button" className="btn" data-testid="steering-activation-test"
          onClick={() => void (async () => {
            try { setActivationResult(await ops.activationTest.mutateAsync()); }
            catch (e) { setActivationResult(null); toast(errText(e, t)); }
          })()}>
          {L('Test activation', 'اختبار التفعيل')}
        </button>
        {committee && (
          <button type="button" className="btn" data-testid="steering-committee-clear"
            onClick={() => needReason() && void (async () => {
              try {
                const r = await ops.committeeClear.mutateAsync({ reason, committee_id: committee.id });
                setClearResult(r); setCfgDraft(null); setSetup(null);
                toast(r.committee_deleted
                  ? L('Committee deleted (it had no submissions).', 'حُذفت اللجنة (لم يكن لها ملفات).')
                  : L('Committee settings cleared and committee disabled; history kept.',
                      'مُسحت إعدادات اللجنة وعُطّلت؛ وبقي التاريخ.'));
              } catch (e) { toast(errText(e, t)); }
            })()}>
            {L('Clear committee / settings', 'مسح اللجنة / إعداداتها')}
          </button>)}
        <button type="button" className="btn" data-testid="steering-activation-wipe"
          onClick={() => needReason() && void run(ops.activationWipe.mutateAsync({ reason }), L('External alert configuration wiped and deactivated.', 'مُسح إعداد التنبيه الخارجي وأُوقف.'))}>
          {L('Wipe external alert', 'مسح التنبيه الخارجي')}
        </button>
        <button type="button" className="btn" data-testid="steering-tick"
          onClick={() => void run(ops.tick.mutateAsync(), L('Follow-up tick done.', 'تمت متابعة الاستحقاقات.'))}>
          {L('Run reminders / escalation', 'تشغيل التذكير والتصعيد')}
        </button>
      </div>

      {activationResult && (
        <section className="card p-4" data-testid="steering-activation-result">
          <h2 className="font-semibold">{L('Activation test result', 'نتيجة اختبار التفعيل')}:{' '}
            <span data-testid="steering-activation-ok">{activationResult.ok
              ? L('ready (ok)', 'جاهزة (ناجح)') : L('not ready (ok=false)', 'غير جاهزة (ok=false)')}</span></h2>
          {!!activationResult.reasons?.length && (
            <ul className="mt-1 list-disc ps-5 text-sm" data-testid="steering-activation-reasons">
              {activationResult.reasons.map((r) => (
                <li key={r}>{{
                  no_committee: L('No committee exists yet — create and activate it below.',
                    'لا لجنة بعد — أنشئها وفعّلها أدناه.'),
                  no_enabled_committee: L('No enabled committee — enable the committee in setup/settings.',
                    'لا لجنة مفعّلة — فعّل اللجنة من الإعداد/الإعدادات.'),
                  enabled_committee_without_active_chair: L('An enabled committee has no active chair in term.',
                    'لجنة مفعّلة بلا رئيس نشط ضمن مدته.'),
                }[r] ?? r}</li>))}
            </ul>)}
          <div className="mt-2 flex flex-wrap gap-2">
            <span className="chip">{L('Committees', 'اللجان')}: {activationResult.committees}</span>
            <span className="chip">{L('Enabled', 'المفعّلة')}: {activationResult.enabled_committees}</span>
            <span className="chip">{L('Active chairs', 'الرؤساء النشطون')}: {activationResult.active_chairs}</span>
            <span className="chip">{L('Pending at committee', 'المعلّق لدى اللجنة')}: {activationResult.pending_at_committee}</span>
            {activationResult.open_follow_up_actions != null && (
              <span className="chip">{L('Open follow-up', 'متابعة مفتوحة')}: {activationResult.open_follow_up_actions}</span>)}
            {activationResult.risk_escalations != null && (
              <span className="chip">{L('Risk escalations', 'تصعيد المخاطر')}: {activationResult.risk_escalations}</span>)}
            {activationResult.tested_at && (
              <span className="chip">{L('Tested at', 'وقت الاختبار')}: {activationResult.tested_at.slice(0, 19).replace('T', ' ')}</span>)}
          </div>
        </section>)}
      {clearResult && (
        <section className="card p-4" data-testid="steering-clear-result">
          <p className="text-sm">
            {clearResult.committee_deleted
              ? L('Committee deleted; it had no submissions.', 'حُذفت اللجنة؛ لم يكن لها ملفات.')
              : L('Committee disabled and its settings cleared.', 'عُطّلت اللجنة ومُسحت إعداداتها.')}
            {' '}{L('Settings rows cleared', 'صفوف إعدادات مُسحت')}: {clearResult.settings_rows}
            {' · '}{L('submissions kept', 'ملفات باقية')}: {clearResult.submissions_kept}
            {' · '}{L('decisions kept', 'قرارات باقية')}: {clearResult.decisions_kept}
            {' · '}{L('evidence kept', 'أدلة باقية')}: {clearResult.evidence_kept}
          </p>
        </section>)}

      {d.report && (
        <section className="card p-4" data-testid="steering-report">
          <h2 className="font-semibold">{L('Committee report, risk escalations and decision follow-up', 'تقرير اللجنة وتصعيد المخاطر ومتابعة القرارات')}</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            <span className="chip">{L('Submissions', 'الملفات')}: {d.report.submissions_total}</span>
            <span className="chip">{L('At committee', 'لدى اللجنة')}: {d.report.by_stage.committee ?? 0}</span>
            <span className="chip">{L('Decisions', 'القرارات')}: {d.report.decisions_total}</span>
            <span className="chip">{L('Approved', 'معتمد')}: {(d.report.by_outcome.approved ?? 0) + (d.report.by_outcome.approved_with_conditions ?? 0)}</span>
            <span className="chip">{L('Open follow-up', 'متابعة مفتوحة')}: {d.report.actions_open}</span>
            <span className="chip">{L('Overdue', 'متأخر')}: {d.report.actions_overdue}</span>
            <span className="chip">{L('Escalated', 'مصعّد')}: {d.report.actions_escalated}</span>
            <span className="chip">{L('Closed', 'مغلق')}: {d.report.actions_closed}</span>
            <span className="chip">{L('Acknowledgement overdue', 'إقرار متأخر')}: {d.report.ack_overdue}</span>
          </div>
          <h3 className="mt-3 font-semibold">{L('Risk escalations', 'تصعيد المخاطر')} ({d.report.risk_escalations.length})</h3>
          {!d.report.risk_escalations.length && <p className="text-sm">{L('No escalated risks.', 'لا مخاطر مصعّدة.')}</p>}
          <ul className="mt-1 space-y-1 text-sm">
            {d.report.risk_escalations.map((r) => (
              <li key={r.submission_id}>
                <button type="button" className="btn" onClick={() => setSelId(r.submission_id)}>{r.title}</button>
                {' · '}{r.kind}{' · '}{r.stage}
                {r.project_code ? ` · ${r.project_code}` : ''}
                {r.escalated_level > 0 && <span className="chip">{L('escalated', 'مصعّد')} {r.escalated_level}</span>}
                {r.risks_summary ? ` — ${r.risks_summary}` : ''}
              </li>))}
          </ul>
          <h3 className="mt-3 font-semibold">{L('Decision follow-up', 'متابعة القرارات')} ({d.report.decision_follow_up.length})</h3>
          {!d.report.decision_follow_up.length && <p className="text-sm">{L('No open decision follow-up.', 'لا متابعة قرارات مفتوحة.')}</p>}
          <ul className="mt-1 space-y-1 text-sm">
            {d.report.decision_follow_up.map((a) => (
              <li key={a.action_id}>
                <button type="button" className="btn" onClick={() => setSelId(a.submission_id)}>{a.title}</button>
                {' · '}{a.submission_title}{' · '}{a.outcome}{' · '}{a.status}
                {' · '}{L('due', 'الاستحقاق')} {a.due_at.slice(0, 10)}
                {a.overdue && <span className="chip">{L('overdue', 'متأخر')}</span>}
                {a.escalation_level > 0 && <span className="chip">{L('escalated', 'مصعّد')} {a.escalation_level}</span>}
              </li>))}
          </ul>
        </section>
      )}



      {uniQ.data && (() => {
        const uni = uniQ.data;
        const draft = uniDraft ?? (uni.settings as unknown as Record<string, unknown>);
        const setUni = (k: string, v: unknown) => setUniDraft({ ...draft, [k]: v });
        const uniBool = (k: string, en: string, arText: string) => (
          <label key={k} className="flex items-center gap-1 text-xs">
            <input type="checkbox" checked={draft[k] !== false} data-testid={`steering-unification-${k}`}
              onChange={(e) => setUni(k, e.target.checked)} />{L(en, arText)}
          </label>);
        return (
          <section className="card space-y-3 p-4" data-testid="steering-unification">
            <h2 className="font-semibold">{L('Committee and decision unification', 'توحيد اللجان والقرارات')}</h2>
            <p className="text-xs text-mute">
              {L('One reference (steering_*): proposals rise Project → PMO → Steering Committee and the decision descends back with central notification and acknowledgement. Legacy registers mirror both directions; nothing is dropped.',
                'مرجع واحد (steering_*): المقترحات تصعد مشروع ← PMO ← اللجنة العليا والقرار ينزل عائدًا بإشعار مركزي وتأكيد اطلاع. السجلات القديمة تنعكس بالاتجاهين؛ لا شيء يُحذف.')}
              {' '}{L('Links', 'الروابط')}: {uni.links}
            </p>
            <div className="flex flex-wrap gap-2" data-testid="steering-unification-sources">
              {Object.entries(uni.sources).map(([table, s]) => (
                <span key={table} className="chip">{table}: {s.linked}/{s.total}</span>))}
            </div>
            <div className="flex flex-wrap gap-3" data-testid="steering-unification-settings">
              {uniBool('enabled', 'Unification enabled', 'التوحيد مفعّل')}
              {uniBool('mirror_legacy_to_steering', 'Mirror legacy → steering', 'انعكاس القديم ← steering')}
              {uniBool('mirror_steering_to_legacy', 'Mirror steering → legacy', 'انعكاس steering ← القديم')}
              {uniBool('route_proposals_to_plc_decisions', 'Proposals to plc register', 'المقترحات إلى سجل plc')}
              {uniBool('route_decisions_to_pmo_register', 'Decisions to PMO register', 'القرارات إلى سجل PMO')}
              {uniBool('route_decisions_to_initiation', 'Decisions to initiation register', 'القرارات إلى سجل الإطلاق')}
              {uniBool('route_votes_to_plc22', 'Votes to plc22', 'الأصوات إلى plc22')}
              {uniBool('route_votes_to_plc_decisions', 'Votes to plc decisions', 'الأصوات إلى قرارات plc')}
            </div>
            <div className="flex flex-wrap gap-2">
              <input className="input" data-testid="steering-unification-default-code"
                value={String(draft.default_committee_code ?? '')}
                onChange={(e) => setUni('default_committee_code', e.target.value)}
                placeholder={L('Default committee code', 'رمز اللجنة الافتراضية')} />
              <input className="input" data-testid="steering-unification-default-name-en"
                value={String(draft.default_committee_name_en ?? '')}
                onChange={(e) => setUni('default_committee_name_en', e.target.value)}
                placeholder={L('Default committee (English)', 'اللجنة الافتراضية (إنجليزي)')} />
              <input className="input" data-testid="steering-unification-default-name-ar"
                value={String(draft.default_committee_name_ar ?? '')}
                onChange={(e) => setUni('default_committee_name_ar', e.target.value)}
                placeholder={L('Default committee (Arabic)', 'اللجنة الافتراضية (عربي)')} />
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-accent" data-testid="steering-unification-save"
                onClick={() => needReason() && void run(
                  ops.unificationSettings.mutateAsync({ ...draft, version: undefined, reason }),
                  L('Unification settings saved.', 'حُفظت إعدادات التوحيد.'))}>
                {L('Save unification settings', 'حفظ إعدادات التوحيد')}
              </button>
              <button type="button" className="btn" data-testid="steering-unification-backfill"
                onClick={() => needReason() && void run(
                  ops.unificationBackfill.mutateAsync({ reason }),
                  L('Legacy rows relinked into steering_*.', 'أُعيد ربط الصفوف القديمة في steering_*.'))}>
                {L('Backfill / relink legacy rows', 'تعبئة / إعادة ربط الصفوف القديمة')}
              </button>
            </div>
          </section>);
      })()}
      <section className="card p-4" data-testid="steering-members">
        <h2 className="font-semibold">{committee ? (ar && committee.name_ar ? committee.name_ar : committee.name_en) : L('No committee yet', 'لا لجنة بعد')}</h2>
        {!committee && <EmptyState title={L('No committee yet — create and activate it in the setup form below (chair, members, sponsor, PMO secretary, presenter, observers).',
          'لا لجنة بعد — أنشئها وفعّلها من نموذج الإعداد أدناه (رئيس، أعضاء، راعٍ، أمانة PMO، مقدم، مراقبون).')} />}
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


      {(() => {
        const draft = setup ?? {
          code: committee?.code ?? 'steering', name_en: committee?.name_en ?? 'Steering Committee',
          name_ar: committee?.name_ar ?? '', scope_kind: committee?.scope_kind ?? 'global',
          project_code: committee?.project_code ?? '', party_key: committee?.party_key ?? '',
          enabled: committee?.enabled ?? true,
          members: (committee?.members ?? []).map((m) => ({
            user_id: m.user_id, role: m.role, term_start: m.term_start ?? '', term_end: m.term_end ?? '',
            alternate_user_id: m.alternate_user_id ?? '', delegate_user_id: m.delegate_user_id ?? '',
            delegate_from: m.delegate_from ?? '', delegate_to: m.delegate_to ?? '', coi: Boolean(m.coi_declared_at),
          })),
        };
        const set = (patch: Partial<typeof draft>) => setSetup({ ...draft, ...patch });
        const setMember = (i: number, patch: Partial<MemberDraft>) =>
          set({ members: draft.members.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
        const cfgd = cfgDraft ?? cfg;
        const setCfg = (k: string, v: unknown) => setCfgDraft({ ...cfgd, [k]: v });
        // Stage gates / higher approval (activation card 26): the PMO
        // delegation limits that decide what must rise to the committee are
        // entered here, in the settings screen, and saved through the same
        // settings door the rules and SQL already enforce.
        const deleg = (cfgd.delegation ?? {}) as Record<string, unknown>;
        const setDeleg = (k: string, v: unknown) => setCfg('delegation', { ...deleg, [k]: v });
        const delegKinds = Array.isArray(deleg.kinds_always_committee)
          ? (deleg.kinds_always_committee as string[]) : [];
        const toggleDelegKind = (kind: string, on: boolean) => setDeleg('kinds_always_committee',
          on ? [...delegKinds, kind] : delegKinds.filter((k) => k !== kind));
        // Completeness keys + automation switches (act25): nested settings
        // merged leaf by leaf by the same settings door (SQL steering_cfg_merge).
        const completeness = (cfgd.completeness ?? {}) as Record<string, unknown>;
        const setCompleteness = (k: string, v: boolean) =>
          setCfg('completeness', { ...completeness, [k]: v });
        const automation = (cfgd.automation ?? {}) as Record<string, unknown>;
        const setAutomation = (k: string, v: boolean) =>
          setCfg('automation', { ...automation, [k]: v });
        // Connect bridge + notification channels: every non-locked bridge key
        // and the default channel list are entered here on the committee
        // screen and saved through the same settings door; meeting_required
        // stays locked false and the external alert stays alert + link only.
        // Destination data, the write-only secret, its connection test and
        // activate/deactivate/archive live in outbound settings.
        const bridge = (cfgd.connect_bridge ?? {}) as Record<string, unknown>;
        const setBridge = (k: string, v: unknown) =>
          setCfg('connect_bridge', { ...bridge, [k]: v });
        const bridgeBool = (k: string, en: string, arText: string) => (
          <label key={k} className="flex items-center gap-1 text-xs">
            <input type="checkbox" checked={bridge[k] !== false}
              data-testid={`steering-cfg-connect-bridge-${k}`}
              onChange={(e) => setBridge(k, e.target.checked)} />{L(en, arText)}
          </label>);
        const channelsCfg = (cfgd.channels ?? {}) as Record<string, unknown>;
        const defaultChannels = Array.isArray(channelsCfg.default)
          ? (channelsCfg.default as string[]) : ['in_app'];
        const toggleDefaultChannel = (c: string, on: boolean) =>
          setCfg('channels', { ...channelsCfg, default: on
            ? [...defaultChannels, c] : defaultChannels.filter((x) => x !== c) });
        const boolField = (k: string, en: string, arText: string, def = false) => (
          <label key={k} className="flex items-center gap-1 text-xs">
            <input type="checkbox" checked={Boolean(cfgd[k] ?? def)} data-testid={`steering-cfg-${k}`}
              onChange={(e) => setCfg(k, e.target.checked)} />{L(en, arText)}
          </label>);
        const numField = (k: string, en: string, arText: string) => (
          <label key={k} className="text-xs">{L(en, arText)}
            <input type="number" className="input ms-1 w-20" data-testid={`steering-cfg-${k}`}
              value={Number(cfgd[k] ?? 0)} onChange={(e) => setCfg(k, Number(e.target.value))} />
          </label>);
        return (
          <section className="card space-y-3 p-4" data-testid="steering-setup">
            <h2 className="font-semibold">{L('Committee setup and activation', 'إعداد اللجنة وتفعيلها')}</h2>
            <label className="block text-sm">{L('Reason (required)', 'السبب (إلزامي)')}
              <input className="input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="steering-setup-reason" />
            </label>
            <div className="flex flex-wrap gap-2">
              <input className="input" data-testid="steering-setup-code" value={draft.code}
                onChange={(e) => set({ code: e.target.value })} placeholder={L('Code', 'الرمز')} />
              <input className="input" data-testid="steering-setup-name-en" value={draft.name_en}
                onChange={(e) => set({ name_en: e.target.value })} placeholder={L('Name (English)', 'الاسم بالإنجليزية')} />
              <input className="input" data-testid="steering-setup-name-ar" value={draft.name_ar}
                onChange={(e) => set({ name_ar: e.target.value })} placeholder={L('Name (Arabic)', 'الاسم بالعربية')} />
              <Select className="input" data-testid="steering-setup-scope" value={draft.scope_kind}
                onChange={(e) => set({ scope_kind: e.target.value })}>
                {['global', 'project', 'party', 'portfolio'].map((v) => <option key={v} value={v}>{v}</option>)}
              </Select>
              <input className="input" data-testid="steering-setup-project" value={draft.project_code}
                onChange={(e) => set({ project_code: e.target.value })} placeholder={L('Project code', 'رمز المشروع')} />
              <input className="input" data-testid="steering-setup-party" value={draft.party_key}
                onChange={(e) => set({ party_key: e.target.value })} placeholder={L('Party key', 'مفتاح الجهة')} />
              <label className="flex items-center gap-1 text-sm">
                <input type="checkbox" data-testid="steering-setup-enabled" checked={draft.enabled}
                  onChange={(e) => set({ enabled: e.target.checked })} />{L('Enabled', 'مفعّلة')}
              </label>
            </div>
            <div className="space-y-2" data-testid="steering-setup-members">
              {draft.members.map((m, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2" data-testid={`steering-setup-member-${i}`}>
                  <input className="input w-72" data-testid={`steering-member-user-${i}`} value={m.user_id}
                    onChange={(e) => setMember(i, { user_id: e.target.value })}
                    placeholder={L('Member user id', 'معرف المستخدم العضو')} />
                  <Select className="input" data-testid={`steering-member-role-${i}`} value={m.role}
                    onChange={(e) => setMember(i, { role: e.target.value })}>
                    {['chair', 'vice_chair', 'member', 'sponsor', 'pmo_secretary', 'presenter', 'observer', 'executive', 'senior_user', 'senior_supplier']
                      .map((v) => <option key={v} value={v}>{v}</option>)}
                  </Select>
                  <input type="date" className="input" data-testid={`steering-member-term-start-${i}`} value={m.term_start}
                    onChange={(e) => setMember(i, { term_start: e.target.value })} />
                  <input type="date" className="input" data-testid={`steering-member-term-end-${i}`} value={m.term_end}
                    onChange={(e) => setMember(i, { term_end: e.target.value })} />
                  <input className="input w-72" data-testid={`steering-member-alternate-${i}`} value={m.alternate_user_id}
                    onChange={(e) => setMember(i, { alternate_user_id: e.target.value })}
                    placeholder={L('Alternate user id', 'معرف البديل')} />
                  <input className="input w-72" data-testid={`steering-member-delegate-${i}`} value={m.delegate_user_id}
                    onChange={(e) => setMember(i, { delegate_user_id: e.target.value })}
                    placeholder={L('Delegate user id', 'معرف المفوَّض')} />
                  <input type="date" className="input" data-testid={`steering-member-delegate-from-${i}`} value={m.delegate_from}
                    onChange={(e) => setMember(i, { delegate_from: e.target.value })} />
                  <input type="date" className="input" data-testid={`steering-member-delegate-to-${i}`} value={m.delegate_to}
                    onChange={(e) => setMember(i, { delegate_to: e.target.value })} />
                  <label className="flex items-center gap-1 text-xs">
                    <input type="checkbox" data-testid={`steering-member-coi-${i}`} checked={m.coi}
                      onChange={(e) => setMember(i, { coi: e.target.checked })} />
                    {L('Conflict declared', 'تعارض مُفصح')}
                  </label>
                  <button type="button" className="btn" data-testid={`steering-member-remove-${i}`}
                    onClick={() => set({ members: draft.members.filter((_, j) => j !== i) })}>
                    {L('Remove', 'إزالة')}
                  </button>
                </div>))}
              <button type="button" className="btn" data-testid="steering-member-add"
                onClick={() => set({ members: [...draft.members, { user_id: '', role: 'member', term_start: '',
                  term_end: '', alternate_user_id: '', delegate_user_id: '', delegate_from: '', delegate_to: '', coi: false }] })}>
                {L('Add member', 'إضافة عضو')}
              </button>
              <button type="button" className="btn btn-accent" data-testid="steering-setup-save"
                onClick={() => needReason() && void run(ops.saveCommittee.mutateAsync({
                  reason, code: draft.code, name_en: draft.name_en, name_ar: draft.name_ar || null,
                  scope_kind: draft.scope_kind, project_code: draft.project_code || null,
                  party_key: draft.party_key || null, enabled: draft.enabled,
                  members: draft.members.filter((m) => m.user_id.trim()).map((m) => ({
                    user_id: m.user_id.trim(), role: m.role, status: 'active',
                    ...(m.term_start ? { term_start: m.term_start } : {}),
                    term_end: m.term_end || null,
                    alternate_user_id: m.alternate_user_id.trim() || null,
                    delegate_user_id: m.delegate_user_id.trim() || null,
                    delegate_from: m.delegate_from || null, delegate_to: m.delegate_to || null,
                    coi_declared_at: m.coi ? new Date().toISOString() : null,
                  })),
                }), L('Committee saved and activated.', 'حُفظت اللجنة وفُعّلت.'))}>
                {L('Save and activate committee', 'حفظ اللجنة وتفعيلها')}
              </button>
            </div>
            <div className="space-y-2 border-t border-line pt-3" data-testid="steering-settings-form">
              <h3 className="font-semibold">{L('Committee settings', 'إعدادات اللجنة')}</h3>
              <div className="flex flex-wrap gap-3">
                {boolField('enabled', 'Enabled', 'مفعّلة')}
                {numField('quorum_pct', 'Quorum %', 'النصاب %')}
                {numField('quorum_min', 'Quorum minimum', 'حد النصاب الأدنى')}
                {boolField('require_chair_for_quorum', 'Chair required for quorum', 'الرئيس لازم للنصاب')}
                {boolField('sponsor_votes', 'Sponsor votes', 'الراعي يصوت')}
                {boolField('secretary_votes', 'Secretary votes', 'الأمانة تصوت')}
                {boolField('require_pmo_review', 'PMO review required', 'مراجعة PMO إلزامية')}
                {boolField('require_sponsor_review', 'Sponsor review required', 'مراجعة الراعي إلزامية')}
                {boolField('require_coi_declaration', 'COI declaration required', 'إفصاح التعارض إلزامي')}
                {boolField('allow_delegation', 'Delegation allowed', 'التفويض مسموح')}
                {boolField('allow_alternate', 'Alternate allowed', 'البديل مسموح')}
                {boolField('veto_enabled', 'Veto enabled', 'النقض مفعّل', true)}
                {boolField('veto_delegable', 'Veto delegable', 'النقض قابل للتفويض')}
                {boolField('veto_requires_note', 'Veto requires note', 'النقض يلزم تعليلًا', true)}
                <label className="text-xs">{L('Veto override % (empty = never)', 'تجاوز النقض % (فارغ = أبدًا)')}
                  <input type="number" min={51} max={100} className="input ms-1 w-20" data-testid="steering-cfg-veto_override_pct"
                    value={cfgd.veto_override_pct == null ? '' : Number(cfgd.veto_override_pct)}
                    onChange={(e) => setCfg('veto_override_pct', e.target.value === '' ? null : Number(e.target.value))} />
                </label>
                <span className="flex flex-wrap items-center gap-2 text-xs" data-testid="steering-cfg-veto_roles">
                  {L('Veto roles', 'أدوار النقض')}:
                  {['chair', 'vice_chair', 'member', 'sponsor', 'pmo_secretary'].map((r) => {
                    const roles = Array.isArray(cfgd.veto_roles) ? (cfgd.veto_roles as string[]) : ['chair'];
                    return (
                      <label key={r} className="flex items-center gap-1">
                        <input type="checkbox" checked={roles.includes(r)} data-testid={`steering-cfg-veto-role-${r}`}
                          onChange={(e) => setCfg('veto_roles', e.target.checked
                            ? [...roles, r] : roles.filter((x) => x !== r))} />{r}
                      </label>);
                  })}
                </span>
                {numField('voting_deadline_days', 'Voting deadline days', 'أيام مهلة التصويت')}
                {numField('decision_due_days', 'Decision due days', 'أيام استحقاق القرار')}
                {numField('condition_due_days', 'Condition due days', 'أيام استحقاق الشرط')}
                {numField('reminder_days_before', 'Reminder days before', 'أيام التذكير قبل')}
                {numField('escalate_after_days', 'Escalate after days', 'التصعيد بعد أيام')}
                {boolField('sign_decision', 'Sign decision', 'توقيع القرار')}
                {boolField('sign_minutes', 'Sign minutes', 'توقيع المحضر')}
                {boolField('notify_members', 'Notify members', 'إشعار الأعضاء')}
                {boolField('show_on_mobile', 'Show on mobile', 'إظهار على الجوال')}
                <label className="text-xs">{L('Meeting mode', 'نمط الاجتماع')}
                  <Select className="input ms-1" data-testid="steering-cfg-meeting_mode"
                    value={String(cfgd.meeting_mode ?? 'async')}
                    onChange={(e) => setCfg('meeting_mode', e.target.value)}>
                    {['async', 'virtual', 'hybrid', 'physical'].map((v) => <option key={v} value={v}>{v}</option>)}
                  </Select>
                </label>
                <label className="text-xs">{L('Chair weight', 'وزن صوت الرئيس')}
                  <input type="number" min={1} max={10} step="0.5" className="input ms-1 w-20"
                    data-testid="steering-cfg-chair_weight"
                    value={Number(cfgd.chair_weight ?? 1)}
                    onChange={(e) => setCfg('chair_weight', Number(e.target.value))} />
                </label>
                <label className="text-xs">{L('Tie break', 'كسر التعادل')}
                  <Select className="input ms-1" data-testid="steering-cfg-tie_break"
                    value={String(cfgd.tie_break ?? 'none')}
                    onChange={(e) => setCfg('tie_break', e.target.value)}>
                    <option value="none">{L('none — stays undecided', 'لا كسر — يبقى غير محسوم')}</option>
                    <option value="chair">{L('chair decides the tie', 'الرئيس يحسم التعادل')}</option>
                  </Select>
                </label>
                {numField('max_voting_rounds', 'Max voting rounds', 'أقصى جولات تصويت')}
                <label className="text-xs">{L('When undecided', 'عند عدم الحسم')}
                  <Select className="input ms-1" data-testid="steering-cfg-on_undecided"
                    value={String(cfgd.on_undecided ?? 're_present')}
                    onChange={(e) => setCfg('on_undecided', e.target.value)}>
                    <option value="re_present">{L('re-present (new round)', 'إعادة عرض (جولة جديدة)')}</option>
                    <option value="escalate">{L('escalate', 'تصعيد')}</option>
                    <option value="close_undecided">{L('close undecided', 'إغلاق بلا حسم')}</option>
                  </Select>
                </label>
                {boolField('prevent_self_approval', 'Prevent self-approval', 'منع الاعتماد الذاتي', true)}
                {boolField('coi_structural_block', 'Structural COI block (presenter cannot vote)',
                  'حظر تعارض هيكلي (المقدم لا يصوت)', true)}
                {boolField('nonbinding_requires_quorum', 'Advice requires quorum',
                  'المشورة تلزم نصابًا')}
                {numField('nonbinding_min_represented', 'Advice min represented', 'حد تمثيل المشورة الأدنى')}
                {boolField('require_evidence_acceptance', 'Evidence acceptance required to close',
                  'قبول الدليل إلزامي للإغلاق')}
                {numField('ack_deadline_days', 'Acknowledgement deadline days', 'أيام مهلة الإقرار')}
                {numField('membership_warn_days', 'Membership expiry warning days', 'أيام التنبيه قبل انتهاء العضوية')}
                {numField('assurance_level', 'Assurance level (0-3)', 'مستوى الضمان (0-3)')}
                {numField('assurance_floor', 'Assurance floor (0-3)', 'حد الضمان الأدنى (0-3)')}
                {boolField('vice_chair_can_decide', 'Vice chair can decide', 'نائب الرئيس يستطيع الحسم', true)}
                {boolField('baseline_effect_required', 'Baseline effect required', 'أثر خط الأساس إلزامي', true)}
                {numField('effect_max_attempts', 'Effect max attempts', 'أقصى محاولات إيصال الأثر')}
                {numField('effect_retry_minutes', 'Effect retry minutes', 'دقائق إعادة إيصال الأثر')}
                <label className="text-xs">{L('Condition task definition id (empty = none)', 'معرف تعريف مهمة الشرط (فارغ = بلا)')}
                  <input type="text" className="input ms-1 w-64" data-testid="steering-cfg-condition_task_def_id"
                    value={String(cfgd.condition_task_def_id ?? '')}
                    onChange={(e) => setCfg('condition_task_def_id', e.target.value.trim() || null)} />
                </label>
                <label className="text-xs">{L('Condition task definition code (empty = none)', 'رمز تعريف مهمة الشرط (فارغ = بلا)')}
                  <input type="text" maxLength={80} className="input ms-1 w-40" data-testid="steering-cfg-condition_task_def_code"
                    value={String(cfgd.condition_task_def_code ?? '')}
                    onChange={(e) => setCfg('condition_task_def_code', e.target.value.trim() || null)} />
                </label>
              </div>
              <div className="space-y-2 border-t border-line pt-2" data-testid="steering-completeness-form">
                <h4 className="text-sm font-semibold">
                  {L('File completeness — mandatory fields', 'اكتمال الملف — الحقول الإلزامية')}</h4>
                <p className="text-xs text-mute">
                  {L('A switched-off field no longer returns the file as deficient in PMO review or auto-triage.',
                    'الحقل المعطّل لا يعود بالملف ناقصًا في مراجعة PMO أو الفرز التلقائي.')}</p>
                <div className="flex flex-wrap gap-3">
                  {([
                    ['evidence_pinned', 'Pinned evidence (version + fingerprint)', 'دليل مثبت (نسخة + بصمة)'],
                    ['deviation_summary', 'Deviation summary', 'ملخص الانحراف'],
                    ['risks', 'Risks', 'المخاطر'],
                    ['options', 'Options', 'الخيارات'],
                    ['recommendation', 'Recommendation', 'التوصية'],
                  ] as Array<[string, string, string]>).map(([k, en, arText]) => (
                    <label key={k} className="flex items-center gap-1 text-xs">
                      <input type="checkbox" checked={completeness[k] !== false}
                        data-testid={`steering-cfg-completeness-${k}`}
                        onChange={(e) => setCompleteness(k, e.target.checked)} />{L(en, arText)}
                    </label>))}
                </div>
              </div>
              <div className="space-y-2 border-t border-line pt-2" data-testid="steering-automation-form">
                <h4 className="text-sm font-semibold">{L('Automation', 'الأتمتة')}</h4>
                <div className="flex flex-wrap gap-3">
                  {([
                    ['auto_triage', 'Auto-triage completeness', 'فرز الاكتمال تلقائيًا'],
                    ['auto_notify', 'Auto-notify', 'إشعار تلقائي'],
                    ['auto_close_round', 'Auto-close expired round', 'إغلاق الجولة المنتهية تلقائيًا'],
                    ['auto_escalate', 'Auto-escalate', 'تصعيد تلقائي'],
                    ['auto_generate_tasks', 'Auto-generate condition tasks', 'توليد مهام الشروط تلقائيًا'],
                    ['auto_follow_up', 'Auto follow-up', 'متابعة تلقائية'],
                    ['auto_close_decision', 'Auto-close decision', 'إغلاق القرار تلقائيًا'],
                    ['auto_escalate_exception', 'Auto-escalate exception', 'تصعيد الاستثناء تلقائيًا'],
                    ['auto_re_present', 'Auto re-present undecided', 'إعادة عرض غير المحسوم تلقائيًا'],
                    ['auto_ack_escalation', 'Auto-escalate late acknowledgement', 'تصعيد الإقرار المتأخر تلقائيًا'],
                    ['auto_effect_retry', 'Auto-retry effects', 'إعادة إيصال الأثر تلقائيًا'],
                    ['auto_baseline_effect', 'Auto baseline effect', 'أثر خط الأساس تلقائيًا'],
                  ] as Array<[string, string, string]>).map(([k, en, arText]) => (
                    <label key={k} className="flex items-center gap-1 text-xs">
                      <input type="checkbox" checked={automation[k] !== false}
                        data-testid={`steering-cfg-automation-${k}`}
                        onChange={(e) => setAutomation(k, e.target.checked)} />{L(en, arText)}
                    </label>))}
                </div>
              </div>
              <div className="space-y-2 border-t border-line pt-2" data-testid="steering-connect-bridge-form">
                <h4 className="text-sm font-semibold">
                  {L('Connect bridge and notification channels', 'جسر Connect وقنوات الإشعار')}</h4>
                <p className="text-xs text-mute">
                  {L('Voting never requires a meeting and the external alert is alert + link only; both are locked. Enter destination data and its write-only secret, test the connection, and activate, deactivate or archive the destination in outbound settings — no server setup and no extra code.',
                    'التصويت لا يلزم اجتماعًا أبدًا والتنبيه الخارجي تنبيه + رابط فقط؛ وكلاهما مقفل. أدخل بيانات الوجهة وسرها للكتابة فقط واختبر الاتصال وفعّل أو عطّل أو أرشف الوجهة في إعدادات outbound — بلا إعداد خادم وبلا كود إضافي.')}</p>
                <div className="flex flex-wrap gap-3">
                  {bridgeBool('enabled', 'Bridge enabled', 'الجسر مفعّل')}
                  {bridgeBool('allow_formal_meeting', 'Formal meeting allowed', 'الاجتماع الرسمي مسموح')}
                  <label className="text-xs">{L('Default meeting provider', 'مزود الاجتماع الافتراضي')}
                    <Select className="input ms-1" data-testid="steering-cfg-connect-bridge-default_provider"
                      value={String(bridge.default_provider ?? 'none')}
                      onChange={(e) => setBridge('default_provider', e.target.value)}>
                      {['none', 'zoom', 'google_meet', 'teams', 'other'].map((v) =>
                        <option key={v} value={v}>{v}</option>)}
                    </Select>
                  </label>
                  <label className="text-xs">{L('Meeting duration minutes', 'مدة الاجتماع بالدقائق')}
                    <input type="number" min={5} max={1440} className="input ms-1 w-20"
                      data-testid="steering-cfg-connect-bridge-meeting_duration_minutes"
                      value={Number(bridge.meeting_duration_minutes ?? 60)}
                      onChange={(e) => setBridge('meeting_duration_minutes', Number(e.target.value))} />
                  </label>
                  {bridgeBool('invite_presenter', 'Invite presenter', 'دعوة المقدم')}
                  {bridgeBool('invite_sponsor', 'Invite sponsor', 'دعوة الراعي')}
                  {bridgeBool('invite_observers', 'Invite observers', 'دعوة المراقبين')}
                  {bridgeBool('invite_alternates_delegates', 'Invite alternates/delegates', 'دعوة البدلاء/المفوضين')}
                  {bridgeBool('minutes_as_evidence', 'Minutes as evidence', 'المحضر دليل')}
                  {bridgeBool('decision_alert_enabled', 'Decision alert enabled', 'تنبيه القرار مفعّل')}
                  {bridgeBool('external_alert_enabled', 'External alert enabled', 'التنبيه الخارجي مفعّل')}
                  <label className="text-xs">{L('Alert retry days', 'أيام إعادة التنبيه')}
                    <input type="number" min={0} max={90} className="input ms-1 w-20"
                      data-testid="steering-cfg-connect-bridge-alert_retry_days"
                      value={Number(bridge.alert_retry_days ?? 7)}
                      onChange={(e) => setBridge('alert_retry_days', Number(e.target.value))} />
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="steering-cfg-channels-default">
                  {L('Default notification channels:', 'قنوات الإشعار الافتراضية:')}
                  {['in_app', 'email', 'sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat'].map((c) => (
                    <label key={c} className="flex items-center gap-1">
                      <input type="checkbox" checked={defaultChannels.includes(c)}
                        data-testid={`steering-cfg-channel-${c}`}
                        onChange={(e) => toggleDefaultChannel(c, e.target.checked)} />{c}
                    </label>))}
                </div>
              </div>
              <div className="space-y-2 border-t border-line pt-2" data-testid="steering-delegation-limits">
                <h4 className="text-sm font-semibold">
                  {L('Stage gates and higher approval — PMO delegation limits',
                    'بوابات المراحل والاعتماد الأعلى — حدود تفويض PMO')}</h4>
                <p className="text-xs text-mute">
                  {L('Only what exceeds these limits rises to the committee; within them PMO decides. Empty means no limit on that axis. Incomplete submissions return before voting.',
                    'ما يتجاوز هذه الحدود فقط يرتفع إلى اللجنة؛ وداخلها يقرر PMO. الفراغ يعني بلا حد على ذلك المحور. والنواقص تعود قبل التصويت.')}</p>
                <div className="flex flex-wrap gap-3">
                  <label className="text-xs">{L('PMO max amount', 'أقصى مبلغ لتفويض PMO')}
                    <input type="number" min="0" className="input ms-1 w-28"
                      data-testid="steering-cfg-delegation-pmo_max_amount"
                      value={deleg.pmo_max_amount == null ? '' : Number(deleg.pmo_max_amount)}
                      onChange={(e) => setDeleg('pmo_max_amount',
                        e.target.value === '' ? null : Number(e.target.value))} />
                  </label>
                  <label className="text-xs">{L('Currency (3 letters)', 'العملة (3 أحرف)')}
                    <input type="text" maxLength={3} className="input ms-1 w-20 uppercase"
                      data-testid="steering-cfg-delegation-currency"
                      value={String(deleg.currency ?? '')}
                      onChange={(e) => setDeleg('currency',
                        e.target.value.trim() === '' ? null : e.target.value.trim().toUpperCase())} />
                  </label>
                  <label className="text-xs">{L('PMO max schedule days', 'أقصى أيام جدول لتفويض PMO')}
                    <input type="number" min="0" className="input ms-1 w-24"
                      data-testid="steering-cfg-delegation-pmo_max_schedule_days"
                      value={deleg.pmo_max_schedule_days == null ? '' : Number(deleg.pmo_max_schedule_days)}
                      onChange={(e) => setDeleg('pmo_max_schedule_days',
                        e.target.value === '' ? null : Number(e.target.value))} />
                  </label>
                  <label className="text-xs">{L('Tolerance %', 'نسبة السماح %')}
                    <input type="number" min="0" max="100" className="input ms-1 w-20"
                      data-testid="steering-cfg-delegation-tolerance_pct"
                      value={Number(deleg.tolerance_pct ?? 0)}
                      onChange={(e) => setDeleg('tolerance_pct', Number(e.target.value))} />
                  </label>
                </div>
                <div className="flex flex-wrap gap-3" data-testid="steering-cfg-delegation-kinds">
                  <span className="text-xs">{L('Always to committee:', 'دائمًا إلى اللجنة:')}</span>
                  {['business_case', 'charter', 'plan', 'report', 'risk', 'change',
                    'gate_pmbok', 'gate_prince2', 'document', 'other',
                    'pac', 'fac', 'dlp_extension', 'retention_release',
                    'capex_approval', 'om_contract_award', 'waiver'].map((kind) => (
                    <label key={kind} className="flex items-center gap-1 text-xs">
                      <input type="checkbox" checked={delegKinds.includes(kind)}
                        data-testid={`steering-cfg-delegation-kind-${kind}`}
                        onChange={(e) => toggleDelegKind(kind, e.target.checked)} />{kind}
                    </label>))}
                </div>
              </div>
              <button type="button" className="btn btn-accent" data-testid="steering-settings-save"
                onClick={() => needReason() && void run(ops.saveSettings.mutateAsync({
                  reason, committee_id: committee?.id ?? null,
                  // Resolved settings echo the global version stamp; it is not a setting.
                  config: Object.fromEntries(Object.entries(cfgd).filter(([k]) => k !== 'version')),
                }), L('Committee settings saved.', 'حُفظت إعدادات اللجنة.'))}>
                {L('Save settings', 'حفظ الإعدادات')}
              </button>
            </div>
          </section>);
      })()}


      <section className="card space-y-3 p-4" data-testid="steering-om-governance">
        <h2 className="font-semibold">{L('O&M governance (dual custody decisions)', 'حوكمة O&M (قرارات العهدة المزدوجة)')}</h2>
        <p className="text-xs text-mute">{L('PAC/FAC, DLP extension, retention release, capex, contract award and waiver are decided on steering_* through governance.authority_matrix — one door, no parallel register. The switch ships OFF; nothing routes while it is off.', 'تُحسم PAC/FAC وتمديد DLP وإفراج المحتجز وCAPEX وإرساء العقد والإعفاء على steering_* عبر governance.authority_matrix — باب واحد بلا سجل موازٍ. الزر مغلق افتراضيًا ولا يمر شيء وهو مغلق.')}</p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm" data-testid="steering-om-governance-state">
            {omEnabled ? L('Activation: ON', 'التفعيل: يعمل') : L('Activation: OFF', 'التفعيل: مغلق')}
          </span>
          <button type="button" className="btn btn-accent" data-testid="steering-om-governance-toggle"
            disabled={!omGov || saveSetting.isPending}
            onClick={() => needReason() && void run(saveSetting.mutateAsync({
              key: 'om.governance', scope: 'global', value: { enabled: !omEnabled },
              reason, version: omGov?.value_version,
            }), omEnabled ? L('O&M governance switched OFF.', 'أُغلقت حوكمة O&M.') : L('O&M governance switched ON.', 'فُعّلت حوكمة O&M.'))}>
            {omEnabled ? L('Switch OFF', 'إغلاق') : L('Switch ON', 'تفعيل')}
          </button>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">{L('Kind', 'النوع')}
            <Select className="input ms-1" data-testid="steering-om-kind" value={om.kind}
              onChange={(e) => setOm({ ...om, kind: e.target.value })}>
              {['pac', 'fac', 'dlp_extension', 'retention_release', 'capex_approval', 'om_contract_award', 'waiver'].map((k) => (
                <option key={k} value={k}>{k}</option>))}
            </Select></label>
          <input className="input w-72" placeholder={L('Project id', 'معرف المشروع')} data-testid="steering-om-project"
            value={om.project_id} onChange={(e) => setOm({ ...om, project_id: e.target.value })} />
          <input className="input w-72" placeholder={L('Title', 'العنوان')} data-testid="steering-om-title"
            value={om.title} onChange={(e) => setOm({ ...om, title: e.target.value })} />
          <input className="input w-32" type="number" min="0" placeholder={L('Amount', 'المبلغ')} data-testid="steering-om-amount"
            value={om.amount} onChange={(e) => setOm({ ...om, amount: e.target.value })} />
          <input className="input w-24" placeholder={L('Currency', 'العملة')} data-testid="steering-om-currency"
            value={om.currency} onChange={(e) => setOm({ ...om, currency: e.target.value.toUpperCase() })} />
          <input className="input w-40" type="number" min="0" placeholder={L('Schedule delta days', 'أيام انحراف الجدول')} data-testid="steering-om-schedule-days"
            value={om.schedule_delta_days} onChange={(e) => setOm({ ...om, schedule_delta_days: e.target.value })} />
          <input className="input w-72" placeholder={L('Contract id (optional)', 'معرف العقد (اختياري)')} data-testid="steering-om-contract"
            value={om.contract_id} onChange={(e) => setOm({ ...om, contract_id: e.target.value })} />
        </div>
        <button type="button" className="btn btn-accent" data-testid="steering-om-submit" disabled={!omEnabled}
          onClick={() => {
            if (!om.project_id.trim() || !om.title.trim()) {
              toast(L('Project id and title are required.', 'يلزم معرف المشروع والعنوان.')); return;
            }
            if (!needReason()) return;
            void run(ops.omProposal.mutateAsync({
              reason, kind: om.kind, project_id: om.project_id.trim(), title: om.title.trim(),
              amount: om.amount ? Number(om.amount) : null,
              currency: om.currency.trim() || null,
              schedule_delta_days: om.schedule_delta_days ? Number(om.schedule_delta_days) : null,
              contract_id: om.contract_id.trim() || null,
              idempotency_key: `om-${om.kind}-${Date.now()}`,
            }), L('O&M file routed through steering_*.', 'مُرّر ملف O&M عبر steering_*.'));
          }}>
          {L('Route O&M decision', 'تمرير قرار O&M')}
        </button>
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
        <div className="mt-4 space-y-2 border-t border-line pt-3" data-testid="steering-raise-form">
          <h3 className="font-semibold">{L('Raise a file to the committee', 'رفع ملف إلى اللجنة')}</h3>
          <p className="text-xs text-mute">{L('Business case, charter, plan, report, risk, change or gate with pinned evidence. Delegation is computed by the system: within PMO delegation PMO decides, only what exceeds it rises; deficiencies return before voting.', 'دراسة جدوى أو ميثاق أو خطة أو تقرير أو مخاطر أو تغيير أو بوابة بأدلة مثبتة النسخة. التفويض محسوب نظاميًا: داخل تفويض PMO يقرر PMO، ولا يرتفع إلا المتجاوز؛ والنواقص تعود قبل التصويت.')}</p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">{L('Committee', 'اللجنة')}
              <Select className="input ms-1" data-testid="steering-raise-committee"
                value={raise.committee_id || d.committees.find((c) => c.enabled)?.id || ''}
                onChange={(e) => setRaise({ ...raise, committee_id: e.target.value })}>
                {d.committees.filter((c) => c.enabled).map((c) => (
                  <option key={c.id} value={c.id}>{ar && c.name_ar ? c.name_ar : c.name_en}</option>))}
              </Select></label>
            <label className="text-sm">{L('Kind', 'النوع')}
              <Select className="input ms-1" data-testid="steering-raise-kind" value={raise.kind}
                onChange={(e) => setRaise({ ...raise, kind: e.target.value })}>
                {['business_case', 'charter', 'plan', 'report', 'risk', 'change', 'gate_pmbok', 'gate_prince2', 'document', 'other', 'pac', 'fac', 'dlp_extension', 'retention_release', 'capex_approval', 'om_contract_award', 'waiver'].map((k) => (
                  <option key={k} value={k}>{k}</option>))}
              </Select></label>
            <input className="input w-72" placeholder={L('Title', 'العنوان')} data-testid="steering-raise-title"
              value={raise.title} onChange={(e) => setRaise({ ...raise, title: e.target.value })} />
            <input className="input w-40" placeholder={L('Project code', 'رمز المشروع')} data-testid="steering-raise-project"
              value={raise.project_code} onChange={(e) => setRaise({ ...raise, project_code: e.target.value })} />
            <input className="input w-40" placeholder={L('Party', 'الجهة')} data-testid="steering-raise-party"
              value={raise.party_key} onChange={(e) => setRaise({ ...raise, party_key: e.target.value })} />
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            <textarea className="input" placeholder={L('Deviation summary', 'ملخص الانحراف')} data-testid="steering-raise-deviation"
              value={raise.deviation_summary} onChange={(e) => setRaise({ ...raise, deviation_summary: e.target.value })} />
            <textarea className="input" placeholder={L('Risks', 'المخاطر')} data-testid="steering-raise-risks"
              value={raise.risks_summary} onChange={(e) => setRaise({ ...raise, risks_summary: e.target.value })} />
            <textarea className="input" placeholder={L('Options', 'الخيارات')} data-testid="steering-raise-options"
              value={raise.options_summary} onChange={(e) => setRaise({ ...raise, options_summary: e.target.value })} />
            <textarea className="input" placeholder={L('Recommendation', 'التوصية')} data-testid="steering-raise-recommendation"
              value={raise.recommendation} onChange={(e) => setRaise({ ...raise, recommendation: e.target.value })} />
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <input className="input w-32" type="number" min="0" placeholder={L('Amount', 'المبلغ')} data-testid="steering-raise-amount"
              value={raise.amount} onChange={(e) => setRaise({ ...raise, amount: e.target.value })} />
            <input className="input w-24" placeholder={L('Currency', 'العملة')} data-testid="steering-raise-currency"
              value={raise.currency} onChange={(e) => setRaise({ ...raise, currency: e.target.value.toUpperCase() })} />
            <input className="input w-40" type="number" min="0" placeholder={L('Schedule delta days', 'أيام انحراف الجدول')} data-testid="steering-raise-schedule-days"
              value={raise.schedule_delta_days} onChange={(e) => setRaise({ ...raise, schedule_delta_days: e.target.value })} />
            <label className="text-sm"><input type="checkbox" data-testid="steering-raise-exceeds" checked={raise.exceeds}
              onChange={(e) => setRaise({ ...raise, exceeds: e.target.checked })} /> {L('Exceeds PMO delegation', 'يتجاوز تفويض PMO')}</label>
            <input className="input w-72" placeholder={L('Delegation basis', 'أساس التجاوز')} data-testid="steering-raise-basis"
              value={raise.delegation_basis} onChange={(e) => setRaise({ ...raise, delegation_basis: e.target.value })} />
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">{L('Evidence kind', 'نوع الدليل')}
              <Select className="input ms-1" data-testid="steering-raise-evidence-kind" value={raise.evidence_kind}
                onChange={(e) => setRaise({ ...raise, evidence_kind: e.target.value })}>
                {['business_case', 'charter', 'plan', 'report', 'risk', 'change', 'gate', 'document', 'other'].map((k) => (
                  <option key={k} value={k}>{k}</option>))}
              </Select></label>
            <input className="input w-64" placeholder={L('Evidence ref (slot:/record:)', 'مرجع الدليل')} data-testid="steering-raise-evidence-ref"
              value={raise.evidence_ref} onChange={(e) => setRaise({ ...raise, evidence_ref: e.target.value })} />
            <input className="input w-32" placeholder={L('Version', 'النسخة')} data-testid="steering-raise-evidence-version"
              value={raise.evidence_version} onChange={(e) => setRaise({ ...raise, evidence_version: e.target.value })} />
          </div>
          <textarea className="input w-full" placeholder={L('Evidence text — its fingerprint is computed by the system and pinned to the decision', 'نص الدليل — بصمته تحسب نظاميًا وتثبت على القرار')} data-testid="steering-raise-evidence-text"
            value={raise.evidence_text} onChange={(e) => setRaise({ ...raise, evidence_text: e.target.value })} />
          <input className="input w-full" placeholder={L('Reason (required)', 'السبب (إلزامي)')} data-testid="steering-raise-reason"
            value={reason} onChange={(e) => setReason(e.target.value)} />
          <button type="button" className="btn btn-accent" data-testid="steering-raise-submit"
            onClick={() => {
              const committeeId = raise.committee_id || d.committees.find((c) => c.enabled)?.id || '';
              if (!committeeId || !raise.title.trim() || !raise.evidence_ref.trim()
                || !raise.evidence_version.trim() || !raise.evidence_text.trim()) {
                toast(L('Committee, title and pinned evidence (ref, version, text) are required.', 'يلزم اللجنة والعنوان ودليل مثبت (مرجع ونسخة ونص).'));
                return;
              }
              if (!needReason()) return;
              void run(ops.submit.mutateAsync({ body: {
                reason, committee_id: committeeId, kind: raise.kind, title: raise.title.trim(),
                project_code: raise.project_code.trim() || null,
                party_key: raise.party_key.trim() || null,
                deviation_summary: raise.deviation_summary, risks_summary: raise.risks_summary,
                options_summary: raise.options_summary, recommendation: raise.recommendation,
                exceeds_pmo_delegation: raise.exceeds, delegation_basis: raise.delegation_basis,
                amount: raise.amount ? Number(raise.amount) : null,
                currency: raise.currency.trim() || null,
                schedule_delta_days: raise.schedule_delta_days ? Number(raise.schedule_delta_days) : null,
                evidence: [{ kind: raise.evidence_kind, ref: raise.evidence_ref.trim(),
                  version_label: raise.evidence_version.trim(),
                  content_text: raise.evidence_text, title: raise.title.trim() }],
              } }), L('File raised to the committee inbox.', 'رُفع الملف إلى وارد اللجنة.'));
            }}>
            {L('Raise to committee', 'رفع إلى اللجنة')}
          </button>
        </div>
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
          <ul className="w-full text-sm" data-testid="steering-evidence">
            <li className="grid grid-cols-4 border-b border-line text-start font-semibold">
              <span className="p-2">{L('Evidence', 'الدليل')}</span><span className="p-2">{L('Version', 'النسخة')}</span>
              <span className="p-2">{L('Fingerprint', 'البصمة')}</span><span className="p-2">{L('Status', 'الحالة')}</span>
            </li>
            {sel.evidence.map((e) => (
              <li key={e.id} className="grid grid-cols-4 border-b border-line">
                <span className="p-2">{e.kind} · {e.title || e.ref}<span className="block text-xs text-mute">{e.ref}</span></span>
                <span className="p-2">{e.version_label}</span>
                <span className="p-2 text-xs">{e.sha256.slice(0, 16)}…</span>
                <span className="p-2">{e.status}</span>
              </li>))}
          </ul>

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
                  <Select className="input mt-1" value={meetingProvider}
                    onChange={(e) => setMeetingProvider(e.target.value)} data-testid="steering-meeting-provider">
                    {['none', 'zoom', 'google_meet', 'teams', 'other'].map((v) => <option key={v} value={v}>{v}</option>)}
                  </Select>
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
                {(sel.connect_bridge?.decision_alerts ?? []).map((al) => (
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
                {(['approve', 'reject', 'veto', 'advice', 'abstain', 'recuse'] as const).map((c) => (
                  <button key={c} type="button" className="btn" data-testid={`steering-vote-${c}`}
                    onClick={() => needReason() && void run(ops.vote.mutateAsync({ id: sel.id, body: { reason, choice: c, coi_declared: coi, note: c === 'veto' ? rationale : '' } }), L('Vote cast.', 'سُجل التصويت.'))}>
                    {c === 'veto' ? L('veto', 'نقض') : c}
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
