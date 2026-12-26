import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useCommitteePolicyReport, useCommitteePolicySettings, useSaveCommitteePolicySettings, useSetCommitteePolicyLink, type CommitteePolicyLink, type CommitteePolicySettings } from '@/api/admin';
import { errText, FormDialog } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/Table';
import { EmptyState, QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';

/** Owner paths that are real routes on main (the rest are shown as text). */
const ROUTES: Record<string, string> = {
  'admin/matrix': '/admin/matrix',
  'admin/delegation': '/admin/delegation',
  'admin/users': '/admin/users',
  'finance-hub': '/finance-hub',
  audit: '/audit',
  'steering-committee': '/steering-committee',
};

/**
 * m209: the committee policy link report. This is not a second committee:
 * it is the #3321 mapping as data — every committee-style policy with the
 * mechanism that actually carries it, its evidence, its carrier state and its
 * proposed owner (the records path that owns the policy). The review workflow
 * (current / needs review / superseded) notifies the System Admins when a
 * policy changes. m210: when show_on_mobile is off, the table hides on a
 * narrow screen and a notice shows instead.
 */
export function CommitteePolicyReport() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const q = useCommitteePolicyReport(true);
  const [dlg, setDlg] = useState<CommitteePolicyLink | null>(null);
  const d = q.data;
  if (!d) return <div data-testid="page-committee-policy"><PageHeader title={t('committeepolicy.title')} subtitle={t('committeepolicy.subtitle')} /><QueryFallback queries={[q]} testid="committee-policy-loading" /></div>;
  const s = d.summary;
  return (
    <div data-testid="page-committee-policy" className="space-y-4">
      <PageHeader title={t('committeepolicy.title')} subtitle={t('committeepolicy.subtitle')} />
      {!d.enabled && <p className="card p-4 text-sm text-mute" data-testid="committee-policy-off">{t('committeepolicy.off')}</p>}
      <div className="flex flex-wrap gap-2" data-testid="committee-policy-summary">
        <span className="chip">{t('committeepolicy.on_main', { count: s.on_main, total: s.total })}</span>
        <span className="chip">{t('committeepolicy.open_pr', { count: s.open_pr })}</span>
        <span className="chip">{t('committeepolicy.excluded', { count: s.excluded })}</span>
        <span className="chip">{t('committeepolicy.current', { count: s.current })}</span>
        <span className="chip">{t('committeepolicy.needs_review', { count: s.needs_review })}</span>
        <span className="chip">{t('committeepolicy.superseded', { count: s.superseded })}</span>
      </div>
      {!d.show_on_mobile && <p className="card p-4 text-sm text-mute md:hidden" data-testid="committee-policy-mobile-off">{t('committeepolicy.mobile_off')}</p>}
      <div className={d.show_on_mobile ? '' : 'hidden md:block'}>
        {!d.items.length ? <EmptyState title={t('committeepolicy.empty')} /> : (
          <div className="overflow-auto rounded border border-line" data-testid="committee-policy-table-wrap">
            <Table className="w-full text-sm">
              <THead><Tr className="border-b border-line text-start">
                <Th className="p-2 text-start">{t('committeepolicy.policy')}</Th><Th className="p-2 text-start">{t('committeepolicy.carrier')}</Th>
                <Th className="p-2 text-start">{t('committeepolicy.carrier_state')}</Th><Th className="p-2 text-start">{t('committeepolicy.owner')}</Th>
                <Th className="p-2 text-start">{t('committeepolicy.review')}</Th><Th className="p-2" />
              </Tr></THead>
              <TBody>
                {d.items.map((p) => (
                  <Tr key={p.key} className="border-b border-line align-top" data-testid={`committee-policy-${p.key}`}>
                    <Td className="p-2"><p className="font-semibold">{ar && p.policy_ar ? p.policy_ar : p.policy_en}</p>
                      <p className="text-xs text-mute">{p.evidence}</p>
                      {p.status_note && <p className="text-xs text-mute">{p.status_note}</p>}
                      {d.steering_committee.route && <p className="text-xs"><Link to={p.steering_committee_route} className="text-link" data-testid={`committee-policy-steering-${p.key}`}>{t('committeepolicy.steering_decision')}</Link></p>}</Td>
                    <Td className="p-2"><p>{ar && p.carrier_ar ? p.carrier_ar : p.carrier_en}</p>
                      <p className="text-xs text-mute">{p.carrier_ref}</p></Td>
                    <Td className="p-2">{t(`committeepolicy.cs_${p.carrier_status}`)}</Td>
                    <Td className="p-2">{ROUTES[p.owner_path]
                      ? <Link to={ROUTES[p.owner_path]} className="text-link">{p.owner_path}</Link>
                      : <span>{p.owner_path}</span>}</Td>
                    <Td className="p-2"><span className="chip">{t(`committeepolicy.rs_${p.review_status}`)}</span></Td>
                    <Td className="p-2 text-end"><button type="button" className="btn" data-testid={`committee-policy-edit-${p.key}`} onClick={() => setDlg(p)}>{t('committeepolicy.change_review')}</button></Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </div>
      <p className="text-xs text-mute">{t('committeepolicy.no_committee_note')}</p>
      {!!d.steering_decisions?.length && (
        <section className="card space-y-2 p-4" data-testid="committee-policy-steering-decisions">
          <h2 className="text-sm font-bold">{t('committeepolicy.steering_decisions_title', { count: d.steering_decision_count })}</h2>
          <ul className="space-y-1 text-sm">
            {d.steering_decisions.map((dec) => (
              <li key={dec.decision_ref} data-testid={`committee-policy-decision-${dec.decision_ref}`}>
                <Link to={dec.route} className="text-link">{dec.decision_ref}</Link>
                <span className="text-mute"> — {dec.outcome} · {dec.status} · {dec.effect_status}</span>
                <span className="block text-xs text-mute">
                  {ar ? 'نسخة الدليل' : 'Evidence version'} {dec.evidence_pack_sha256.slice(0, 12)}…
                  {dec.project_display_code ? ` · ${dec.project_display_code}` : ''}
                  {` · ${ar ? 'أصوات النصاب المسجلة' : 'Recorded quorum votes'} ${dec.quorum_votes_recorded}`}
                  {` · ${ar ? 'الشروط/المهام المغلقة' : 'Conditions/tasks closed'} ${dec.actions_closed}/${dec.actions_total}`}
                  {` · ${ar ? 'أدلة الإغلاق' : 'Closure evidence'} ${dec.closure_evidence_count}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {d.steering_committee.route && (
        <p className="card p-4 text-sm" data-testid="committee-policy-steering-link">
          {ar ? 'اللجنة العليا نفسها — الأعضاء والوارد والنصاب والتصويت وملف القرار الموقع — في شاشتها الموحدة، وهي مكان القرار الوحيد؛ هذا التقرير إحالة فقط: '
              : 'The steering committee itself — members, inbox, quorum, voting and the signed decision file — lives on its unified screen, the sole decision place; this report is a referral only: '}
          <Link to={d.steering_committee.route} className="text-link">{ar ? 'اللجنة العليا' : 'Steering Committee'}</Link>
        </p>
      )}
      <PolicySettings />
      {dlg && <PolicyReviewDialog item={dlg} version={d.version} onClose={() => setDlg(null)} />}
    </div>
  );
}

/** The review workflow dialog: a new review status, a note and a reason (step-up, audited, change notice). */
function PolicyReviewDialog({ item, version, onClose }: { item: CommitteePolicyLink; version: number; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [status, setStatus] = useState<CommitteePolicyLink['review_status']>(item.review_status);
  const [note, setNote] = useState(item.status_note ?? '');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const m = useSetCommitteePolicyLink();
  const submit = () => {
    setErr(null);
    m.mutate({ key: item.key, review_status: status, note: note.trim(), version, reason: reason.trim() },
      { onSuccess: () => { toast(t('committeepolicy.saved')); onClose(); }, onError: (e) => setErr(errText(e, t)) });
  };
  return (
    <FormDialog open onClose={onClose} testid="committee-policy-dialog" title={t('committeepolicy.change_title', { key: item.key })}
      disabled={!note.trim() || !reason.trim() || m.isPending} busy={m.isPending} error={err} onSubmit={submit}>
      <label className="block text-sm font-semibold">{t('committeepolicy.review')}
        <Select className="input mt-1 w-full" value={status} onChange={(e) => setStatus(e.target.value as CommitteePolicyLink['review_status'])} data-testid="committee-policy-status">
          <option value="current">{t('committeepolicy.rs_current')}</option><option value="needs_review">{t('committeepolicy.rs_needs_review')}</option><option value="superseded">{t('committeepolicy.rs_superseded')}</option>
        </Select>
      </label>
      <label className="mt-3 block text-sm font-semibold">{t('committeepolicy.note')}
        <textarea className="input mt-1 w-full" maxLength={500} rows={3} value={note} onChange={(e) => setNote(e.target.value)} data-testid="committee-policy-note" />
      </label>
      <label className="mt-3 block text-sm font-semibold">{t('common.reason')}
        <input className="input mt-1 w-full" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="committee-policy-reason" />
      </label>
    </FormDialog>
  );
}

/** The report settings (review cadence, change notice, mobile). Shown only to readers of the settings screen; System Admin only to save. */
function PolicySettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useCommitteePolicySettings(true);
  const [form, setForm] = useState<CommitteePolicySettings | null>(null);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const m = useSaveCommitteePolicySettings();
  const d = q.data;
  const cur = form ?? d;
  if (!cur) return q.isError ? null : <QueryFallback queries={[q]} testid="committee-policy-settings-loading" />;
  const save = () => {
    setErr(null);
    m.mutate({ version: cur.version, body: { enabled: cur.enabled, review_cadence_days: cur.review_cadence_days, notify_on_change: cur.notify_on_change, show_on_mobile: cur.show_on_mobile, show_steering_link: cur.show_steering_link, reason: reason.trim() } },
      { onSuccess: () => { toast(t('committeepolicy.settings_saved')); setForm(null); setReason(''); }, onError: (e) => setErr(errText(e, t)) });
  };
  return (
    <section className="card space-y-3 p-4" aria-label={t('committeepolicy.settings_title')} data-testid="committee-policy-settings">
      <h2 className="text-sm font-bold">{t('committeepolicy.settings_title')}</h2>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-1"><input type="checkbox" checked={cur.enabled} onChange={(e) => setForm({ ...cur, enabled: e.target.checked })} data-testid="committee-policy-enabled" />{t('committeepolicy.enabled')}</label>
        <label className="flex items-center gap-1">{t('committeepolicy.cadence')}
          <input type="number" className="input w-20" min={1} max={365} value={cur.review_cadence_days} onChange={(e) => setForm({ ...cur, review_cadence_days: Number(e.target.value) })} data-testid="committee-policy-cadence" />
          {t('committeepolicy.days')}</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={cur.notify_on_change} onChange={(e) => setForm({ ...cur, notify_on_change: e.target.checked })} data-testid="committee-policy-notify" />{t('committeepolicy.notify')}</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={cur.show_on_mobile} onChange={(e) => setForm({ ...cur, show_on_mobile: e.target.checked })} data-testid="committee-policy-mobile" />{t('committeepolicy.show_on_mobile')}</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={cur.show_steering_link} onChange={(e) => setForm({ ...cur, show_steering_link: e.target.checked })} data-testid="committee-policy-steering-link-toggle" />{t('committeepolicy.show_steering_link')}</label>
      </div>
      <label className="block text-sm font-semibold">{t('common.reason')}
        <input className="input mt-1 w-full" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="committee-policy-settings-reason" />
      </label>
      {err && <p className="text-sm text-bad" role="alert">{err}</p>}
      <button type="button" className="btn" disabled={!reason.trim() || m.isPending} onClick={save} data-testid="committee-policy-settings-save">{t('common.save')}</button>
    </section>
  );
}
