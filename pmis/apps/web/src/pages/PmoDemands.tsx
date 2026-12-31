import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  useDecidePmoDemand, useMyPmoDemands, usePmoDemand, usePmoDemands, usePmoDemandSettings, useScorePmoDemand, useSubmitPmoDemand, useWithdrawPmoDemand,
  type PmoDemand,
} from '@/api/pmoDemand';
import { useMe } from '@/api/hooks';
import { useSites } from '@/api/sites';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { Select } from '@/components/ui/Select';
import { useDemandCapacity, useDemandCreateNow, useDemandDedupe, useDemandDrain, useDemandQueue } from '@/api/pmoTail';
import { PmoPicker } from '@/components/PmoPicker';

const STATUSES = ['submitted', 'scored', 'accepted', 'deferred', 'rejected', 'withdrawn'] as const;
const num = (s: string) => (s === '' || Number.isNaN(Number(s)) ? 0 : Number(s));

type Dlg =
  | { t: 'new' }
  | { t: 'score'; d: PmoDemand }
  | { t: 'decide'; d: PmoDemand; decision: 'accept' | 'defer' | 'reject' }
  | { t: 'withdraw'; d: PmoDemand };

/**
 * Demands (PMO-02, migration 9612): submit a project demand for a site, score it against the weighted criteria,
 * and decide it (accept with funding, defer or reject) with a reason. A System Admin scores and decides; the
 * requester never decides an own demand. The database enforces every rule, including the funding ceiling.
 */
export function PmoDemands() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const me = useMe(true);
  const settings = usePmoDemandSettings();
  const [status, setStatus] = useState('');
  const all = usePmoDemands(status);
  const mine = useMyPmoDemands();
  const sites = useSites({ q: '', region_id: '', scenario: '', overall_status: '', stage_code: '' });
  const submit = useSubmitPmoDemand();
  const score = useScorePmoDemand();
  const decide = useDecidePmoDemand();
  const withdraw = useWithdrawPmoDemand();
  const queue = useDemandQueue(); const drain = useDemandDrain(); const createNow = useDemandCreateNow();
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [openId, setOpenId] = useState('');
  const detail = usePmoDemand(openId, !!openId);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [siteId, setSiteId] = useState('');
  const [amount, setAmount] = useState('');
  const [scores, setScores] = useState<Record<string, number>>({});
  const [funding, setFunding] = useState('');
  const [govId, setGovId] = useState('');
  const [pmId, setPmId] = useState('');
  const [projType, setProjType] = useState('delivery');
  const [goLive, setGoLive] = useState('');
  const [portfolioId, setPortfolioId] = useState('');
  const [currency, setCurrency] = useState('LYD');
  const isAdmin = me.data?.is_system_admin === true;
  const myId = me.data?.user.id;
  const list = isAdmin ? all : mine;
  const dedupe = useDemandDedupe(siteId, title);
  const capacity = useDemandCapacity(siteId, amount);
  if (!settings.data) return <QueryFallback queries={[settings]} testid="pmodemands-loading" />;
  const criteria = settings.data.scoring_criteria;
  const close = () => setDlg(null);
  const done = (msg: string) => { toast(t(msg)); close(); };
  const when = (iso: string | null) => (iso ? fmtDateTime(iso, i18n.language) : '');
  const siteItems = sites.data?.pages.flatMap((p) => p.items) ?? [];
  const openNew = () => { setTitle(''); setDescription(''); setSiteId(''); setAmount(''); setDlg({ t: 'new' }); };
  const openScore = (d: PmoDemand) => {
    const init: Record<string, number> = {};
    for (const c of criteria) init[c.code] = d.scores?.find((s) => s.criterion_code === c.code)?.score ?? 0;
    setScores(init);
    setDlg({ t: 'score', d });
  };
  const openDecide = (d: PmoDemand, decision: 'accept' | 'defer' | 'reject') => { setFunding(''); setGovId(''); setPmId(''); setProjType('delivery'); setGoLive(''); setPortfolioId(''); setCurrency('LYD'); setDlg({ t: 'decide', d, decision }); };

  return (
    <div className="space-y-3" data-testid="page-pmodemands">
      <section className="card space-y-2 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold">{t('pmodem.demands_title')}</h2>
          <button type="button" className="btn btn-accent px-2 py-1 text-xs" data-testid="pmodemands-new" onClick={openNew}>{t('pmodem.new_demand')}</button>
        </div>
        <p className="text-sm text-mute">{t('pmodem.demands_note')}</p>
        <div className="flex flex-wrap gap-2">
          <label className="text-sm">{t('pmodem.filter_status')}
            <Select className="input" value={status} onChange={(e) => setStatus(e.target.value)} data-testid="pmodemands-status-filter">
              <option value="">{t('pmodem.all_statuses')}</option>
              {STATUSES.map((s) => <option key={s} value={s}>{t(`pmodem.status_${s}`)}</option>)}
            </Select>
          </label>
          <Link className="btn px-2 py-1 text-xs" to="/admin/settings/screens/pmo-demand">{t('pmodem.settings_link')}</Link>
        </div>
      </section>

      <section className="card space-y-2 p-4" data-testid="pmodemands-list">
        {!list.data ? <QueryFallback queries={[list]} testid="pmodemands-list-loading" /> : list.data.length === 0 ? (
          <p className="text-sm text-mute" data-testid="pmodemands-empty">{t('pmodem.no_demands')}</p>
        ) : (
          <ul className="space-y-2">
            {list.data.map((d) => (
              <li key={d.id} className="rounded border border-line p-2 text-sm" data-testid={`pmodemands-d-${d.id}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button type="button" className="font-semibold underline" data-testid={`pmodemands-open-${d.id}`} onClick={() => setOpenId(openId === d.id ? '' : d.id)}>
                    {d.code} · {d.title}
                  </button>
                  <span className="chip" data-testid={`pmodemands-status-${d.id}`}>{t(`pmodem.status_${d.status}`)}</span>
                </div>
                <p className="text-xs text-mute">{d.site_name} · {t('pmodem.requested_by', { who: d.requester_name })} · {d.requested_amount}{d.total_score !== null && ` · ${t('pmodem.score_total', { score: d.total_score })}`}</p>
                <p className="text-xs text-mute">{t('pmodem.created', { at: when(d.created_at) })}</p>
                {d.decision_reason && <p className="text-xs text-mute">{t('pmodem.reason_line', { why: d.decision_reason })}</p>}
                <div className="mt-1 flex flex-wrap gap-2">
                  {isAdmin && (d.status === 'submitted' || d.status === 'scored') && (
                    <>
                      <button type="button" className="btn px-2 py-1 text-xs" data-testid={`pmodemands-score-${d.id}`} onClick={() => openScore(d)}>{t('pmodem.score')}</button>
                      <button type="button" className="btn px-2 py-1 text-xs" data-testid={`pmodemands-accept-${d.id}`} onClick={() => openDecide(d, 'accept')}>{t('pmodem.accept')}</button>
                      <button type="button" className="btn px-2 py-1 text-xs" data-testid={`pmodemands-defer-${d.id}`} onClick={() => openDecide(d, 'defer')}>{t('pmodem.defer')}</button>
                      <button type="button" className="btn px-2 py-1 text-xs" data-testid={`pmodemands-reject-${d.id}`} onClick={() => openDecide(d, 'reject')}>{t('pmodem.reject')}</button>
                    </>
                  )}
                  {(d.status === 'submitted' || d.status === 'scored') && myId === d.requested_by && (
                    <button type="button" className="btn px-2 py-1 text-xs" data-testid={`pmodemands-withdraw-${d.id}`} onClick={() => setDlg({ t: 'withdraw', d })}>{t('pmodem.withdraw')}</button>
                  )}
                </div>
                {openId === d.id && detail.data?.scores && (
                  <ul className="mt-2 space-y-1 border-t border-line pt-2 text-xs" data-testid={`pmodemands-scores-${d.id}`}>
                    {detail.data.scores.map((s) => (
                      <li key={s.criterion_code} className="flex justify-between gap-2">
                        <span>{s.label_en} ({s.weight}%)</span><span>{s.score} / 5 · {s.scorer_name}</span>
                      </li>
                    ))}
                    {detail.data.scores.length === 0 && <li className="text-mute">{t('pmodem.scores_empty')}</li>}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {dlg?.t === 'new' && (
        <FormDialog open onClose={close} testid="pmodemands-new-dialog" withReason={false} title={t('pmodem.new_demand')} busy={submit.isPending} error={submit.isError ? errText(submit.error, t) : null}
          disabled={!title.trim() || title.trim().length < 3 || !siteId || num(amount) <= 0}
          onSubmit={() => submit.mutate({ title: title.trim(), description: description.trim() || null, site_id: siteId, requested_amount: num(amount) }, { onSuccess: () => done('pmodem.submitted') })}>
          <label className="block text-sm">{t('pmodem.title_label')}<input className="input w-full" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} data-testid="pmodemands-title" /></label>
          <label className="block text-sm">{t('pmodem.description_label')}<input className="input w-full" maxLength={4000} value={description} onChange={(e) => setDescription(e.target.value)} data-testid="pmodemands-description" /></label>
          <label className="block text-sm">{t('pmodem.site_label')}
            <Select className="input w-full" value={siteId} onChange={(e) => setSiteId(e.target.value)} data-testid="pmodemands-site">
              <option value="">{t('pmodem.pick_site')}</option>
              {siteItems.map((s) => <option key={s.id} value={s.id}>{s.site_code} · {s.name}</option>)}
            </Select>
          </label>
          <label className="block text-sm">{t('pmodem.amount_label')}<input className="input w-full" type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="pmodemands-amount" /></label>
        </FormDialog>
      )}

      {dlg?.t === 'score' && (
        <FormDialog open onClose={close} testid="pmodemands-score-dialog" title={t('pmodem.score')} busy={score.isPending} error={score.isError ? errText(score.error, t) : null}
          onSubmit={(reason) => score.mutate({ id: dlg.d.id, version: dlg.d.row_version, body: { scores: criteria.map((c) => ({ criterion_code: c.code, score: scores[c.code] ?? 0 })), reason } }, { onSuccess: () => done('settings.audited') })}>
          <p className="text-sm text-mute">{dlg.d.code} · {dlg.d.title}</p>
          {criteria.map((c) => (
            <label key={c.code} className="block text-sm">{c.label_en} ({c.weight}%)
              <input className="input w-full" type="number" min={0} max={5} value={scores[c.code] ?? 0} onChange={(e) => setScores({ ...scores, [c.code]: Math.max(0, Math.min(5, num(e.target.value))) })} data-testid={`pmodemands-score-${c.code}`} />
            </label>
          ))}
        </FormDialog>
      )}

      {dlg?.t === 'decide' && (
        <FormDialog open onClose={close} testid="pmodemands-decide-dialog" title={t(`pmodem.${dlg.decision}`)} busy={decide.isPending} error={decide.isError ? errText(decide.error, t) : null}
          disabled={dlg.decision === 'accept' && (num(funding) < 0 || num(funding) > dlg.d.requested_amount)}
          onSubmit={(reason) => decide.mutate({ id: dlg.d.id, version: dlg.d.row_version, body: { decision: dlg.decision, funding_amount: dlg.decision === 'accept' ? num(funding) : null, reason, governance_decision_id: govId.trim() || null, project_manager_id: dlg.decision === 'accept' ? (pmId || null) : null, project_type: dlg.decision === 'accept' ? projType : null, go_live_date: dlg.decision === 'accept' ? (goLive || null) : null, portfolio_id: dlg.decision === 'accept' ? (portfolioId || null) : null, funding_currency: dlg.decision === 'accept' ? currency : null } }, { onSuccess: () => done('settings.audited') })}>
          <p className="text-sm text-mute">{dlg.d.code} · {dlg.d.title} · {t('pmodem.requested_amount_line', { amount: dlg.d.requested_amount })}</p>
          {dlg.decision === 'accept' && (
            <>
              <label className="block text-sm">{t('pmodem.funding_amount')}<input className="input w-full" type="number" min={0} max={dlg.d.requested_amount} value={funding} onChange={(e) => setFunding(e.target.value)} data-testid="pmodemands-funding" /></label>
              <label className="block text-sm">{t('pmodem.funding_currency')}<input className="input w-full" maxLength={3} value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} data-testid="pmodemands-currency" /></label>
              <label className="block text-sm">{t('pmodem.project_manager')}
                <PmoPicker kind="users" value={pmId} onChange={setPmId} testId="pmodemands-pm" ariaLabel={t('pmodem.project_manager')} /></label>
              <p className="text-xs text-mute">{t('pmodem.project_manager_default')}</p>
              <label className="block text-sm">{t('pmodem.project_type')}
                <Select className="input w-full" value={projType} onChange={(e) => setProjType(e.target.value)} data-testid="pmodemands-type">
                  {(['delivery', 'program', 'operations', 'strategic'] as const).map((v) => <option key={v} value={v}>{t(`pmodem.type_${v}`)}</option>)}
                </Select></label>
              <label className="block text-sm">{t('pmodem.go_live_date')}<input className="input w-full" type="date" value={goLive} onChange={(e) => setGoLive(e.target.value)} data-testid="pmodemands-go-live" /></label>
              <label className="block text-sm">{t('pmodem.portfolio')}
                <PmoPicker kind="portfolios" value={portfolioId} onChange={setPortfolioId} testId="pmodemands-portfolio" ariaLabel={t('pmodem.portfolio')} /></label>
            </>
          )}
          <label className="block text-sm">{t('pmodem.governance_id')}<input className="input w-full" value={govId} placeholder={t('pmodem.governance_optional')} onChange={(e) => setGovId(e.target.value)} data-testid="pmodemands-gov" /></label>
          <p className="text-xs text-mute">{t('pmodem.governance_note')}</p>
        </FormDialog>
      )}

      {/* PMO-15: queued demands, manual drain, duplicate + capacity pre-checks. */}
      <section className="card space-y-2 p-4" data-testid="demand-queue">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">{t('pmoTail.queued')}</h3>
          <button type="button" className="btn btn-accent" data-testid="demand-drain" disabled={drain.isPending}
            onClick={() => drain.mutate(undefined, { onSuccess: () => toast(t('pmoTail.create_now')) })}>{t('pmoTail.create_now')}</button>
        </div>
        <ul className="space-y-1">{(queue.data?.items ?? []).map((q) => (
          <li key={String(q.demand_id)} className="flex flex-wrap gap-2 text-sm" data-testid={`queued-${String(q.demand_id)}`}>
            <span className="mono">{String(q.demand_id)}</span><span>{String(q.status)}</span>
            {q.project_id ? <Link className="underline" to={`/projects/${String(q.project_id)}`}>{String(q.project_id)}</Link>
              : <button type="button" className="btn" data-testid={`create-now-${String(q.demand_id)}`}
                  onClick={() => createNow.mutate(String(q.demand_id))}>{t('pmoTail.create_now')}</button>}
          </li>))}</ul>
        {dedupe.data?.duplicate === true && <p role="alert" className="text-sm text-lateInk" data-testid="demand-duplicate">{t('pmoTail.duplicate')}: {String(dedupe.data.code ?? '')}</p>}
        {capacity.data && siteId && <p className="text-sm text-mute" data-testid="demand-capacity">{t('pmoTail.capacity')}: {String(capacity.data.open_demands ?? '')}/{String(capacity.data.max_open_per_site ?? '')}</p>}
      </section>

      {dlg?.t === 'withdraw' && (
        <FormDialog open onClose={close} testid="pmodemands-withdraw-dialog" withReason={false} title={t('pmodem.withdraw')} busy={withdraw.isPending} error={withdraw.isError ? errText(withdraw.error, t) : null}
          onSubmit={() => withdraw.mutate({ id: dlg.d.id }, { onSuccess: () => done('pmodem.withdrawn') })} />
      )}
    </div>
  );
}
