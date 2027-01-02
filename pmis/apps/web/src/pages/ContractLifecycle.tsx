import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QueryFallback } from '@/components/States';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors, fieldAria, fieldErrorId } from '@/lib/fields';
import {
  CONTRACT_STATES, type AmendmentBody, type ContractCreateBody, type ContractState,
  useAddAmendment, useApplyAmendment, useApproveAmendment, useCompleteRenewal, useContractLifecycleDetail,
  useContractLifecycleExpiry, useContractLifecycleList, useContractLifecycleSummary, useCreateContract,
  useContractLifecycleSettings, useRejectAmendment, useSaveSiteEsgAsset, useSiteEsgAsset,
  useSiteEsgAssetSettings, useStartRenewal, useTransitionContract,
} from '@/api/contractLifecycle';
import { Select } from '@/components/ui/Select';

const EMPTY_CREATE: ContractCreateBody = {
  contract_ref: '', title_en: '', title_ar: '', project_label: '', site_id: '', contractor_record_id: '',
  contract_value: undefined, currency: '', advance_amount: undefined, advance_record_id: '',
  start_date: '', end_date: '', signed_date: '', award_date: '', renewal_due_date: '', auto_renewal: false,
  renewal_notice_days: undefined, renewal_terms: '',
};
const EMPTY_AMEND: AmendmentBody = { amendment_type: 'scope', title: '', value_delta: undefined, new_end_date: '', effective_date: '', reason: '' };

/**
 * PMO-12 (migration 9636): the contract lifecycle page — draft -> award -> active -> amendments -> renewal -> closure.
 * The contractor, site and advance links are ids copied from the Companies, Sites and Advances screens; the page
 * resolves them to names and the open advance balance. The PMO type is shown, never used to hide anything.
 */
export function ContractLifecycle() {
  const { t } = useTranslation();
  const toast = useToast();
  const [state, setState] = useState('');
  const [search, setSearch] = useState('');
  const [expiring, setExpiring] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [create, setCreate] = useState<ContractCreateBody>(EMPTY_CREATE);
  const [reason, setReason] = useState('');
  const [amend, setAmend] = useState<AmendmentBody>(EMPTY_AMEND);
  const [renewal, setRenewal] = useState({ new_end_date: '', value_delta: '', reason: '' });

  // The enabled setting gates the page as it gates the API: off shows the notice and asks for nothing.
  const settings = useContractLifecycleSettings();
  const enabled = settings.lifecycle.enabled;
  const summary = useContractLifecycleSummary(enabled);
  const expiry = useContractLifecycleExpiry(enabled);
  const list = useContractLifecycleList({ state: state || undefined, search: search || undefined, expiring, limit: 50 }, enabled);
  const detail = useContractLifecycleDetail(selectedId, enabled);
  const doCreate = useCreateContract();
  const doTransition = useTransitionContract();
  const doAddAmend = useAddAmendment();
  const doApprove = useApproveAmendment();
  const doReject = useRejectAmendment();
  const doApply = useApplyAmendment();
  const doStartRenewal = useStartRenewal();
  const doCompleteRenewal = useCompleteRenewal();

  const errs = fieldErrors(doCreate.error ?? doTransition.error ?? doAddAmend.error ?? doCompleteRenewal.error);
  const err = (p: string) => errs[p] && <p role="alert" id={fieldErrorId(p)} className="text-xs text-lateInk">{t(`fieldError.${errs[p]}`, { defaultValue: errs[p] })}</p>;
  const anyError = [doCreate, doTransition, doAddAmend, doApprove, doReject, doApply, doStartRenewal, doCompleteRenewal].find((m) => m.isError && !Object.keys(errs).length);

  const num = (v: string) => (v.trim() === '' ? undefined : Number(v));
  const clean = (b: ContractCreateBody): ContractCreateBody => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(b)) if (v !== '' && v !== undefined) out[k] = v;
    return out as unknown as ContractCreateBody;
  };
  const submitCreate = () => {
    doCreate.mutate(clean(create), {
      onSuccess: (d) => { toast(t('cl.created')); setShowCreate(false); setCreate(EMPTY_CREATE); setSelectedId(d.id); },
    });
  };
  const move = (to: ContractState, closure = false) => {
    if (!selectedId) return;
    doTransition.mutate(
      { id: selectedId, body: { to_state: to, reason: reason || undefined, closure_reason: closure ? reason || undefined : undefined } },
      { onSuccess: () => { toast(t('cl.moved', { state: t(`cl.state_${to}`) })); setReason(''); } },
    );
  };
  const actions: { to: ContractState; label: string; closure?: boolean }[] = (() => {
    const s = detail.data?.state;
    if (!s) return [];
    if (s === 'draft') return [{ to: 'awarded', label: 'cl.award' }, { to: 'terminated', label: 'cl.terminate', closure: true }];
    if (s === 'awarded') return [{ to: 'active', label: 'cl.activate' }, { to: 'terminated', label: 'cl.terminate', closure: true }];
    if (s === 'active') return [
      { to: 'suspended', label: 'cl.suspend' }, { to: 'closed', label: 'cl.close', closure: true }, { to: 'terminated', label: 'cl.terminate', closure: true },
    ];
    if (s === 'suspended') return [
      { to: 'active', label: 'cl.resume' }, { to: 'closed', label: 'cl.close', closure: true }, { to: 'terminated', label: 'cl.terminate', closure: true },
    ];
    if (s === 'expired') return [{ to: 'closed', label: 'cl.close', closure: true }, { to: 'terminated', label: 'cl.terminate', closure: true }];
    if (s === 'renewal_pending') return [{ to: 'closed', label: 'cl.close', closure: true }, { to: 'terminated', label: 'cl.terminate', closure: true }];
    return [];
  })();

  const d = detail.data;
  const levelTone = (level: string) => (level === 'expired' ? 'text-lateInk' : level === 'critical' ? 'text-lateInk' : level === 'warning' ? 'text-amber-700' : 'text-mute');

  return (
    <div className="space-y-4" data-testid="page-contract-lifecycle">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold">{t('cl.title')}</h1>
          <p className="text-sm text-mute">{t('cl.note')}</p>
          {summary.data?.pmo_type && <p className="text-xs text-mute">{summary.data.pmo_type}</p>}
        </div>
        {enabled && <button type="button" className="btn btn-accent" data-testid="cl-new" onClick={() => setShowCreate((v) => !v)}>{t('cl.new')}</button>}
      </div>

      {!enabled ? (
        <p className="card p-4 text-mute" data-testid="cl-disabled">{t('cl.disabled')}</p>
      ) : summary.isError || expiry.isError || list.isError ? (
        <p role="alert" className="card p-4 text-lateInk">{errText(summary.error ?? expiry.error ?? list.error, t)}</p>
      ) : !summary.data || !list.data ? (
        <QueryFallback queries={[summary, list]} />
      ) : (
        <>
          <section className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="cl-summary">
            <div className="card p-3"><p className="text-xs text-mute">{t('cl.total')}</p><p className="text-xl font-bold">{summary.data.total}</p></div>
            <div className="card p-3"><p className="text-xs text-mute">{t('cl.active')}</p><p className="text-xl font-bold">{summary.data.by_state.active}</p></div>
            <div className="card p-3"><p className="text-xs text-mute">{t('cl.expiring')}</p><p className="text-xl font-bold">{summary.data.expiring}</p></div>
            <div className="card p-3"><p className="text-xs text-mute">{t('cl.renewal_due')}</p><p className="text-xl font-bold">{summary.data.renewal_due}</p></div>
            {summary.data.totals.map((row) => (
              <div key={row.currency} className="card p-3"><p className="text-xs text-mute">{t('cl.live_value', { currency: row.currency })}</p><p className="text-xl font-bold">{row.total_value.toLocaleString()} {row.currency}</p></div>
            ))}
          </section>

          {expiry.data && expiry.data.items.filter((i) => i.level === 'expired' || i.level === 'critical').length > 0 && (
            <section className="card space-y-1 p-4" data-testid="cl-alerts">
              <h2 className="font-bold">{t('cl.alerts_title')}</h2>
              {expiry.data.items.filter((i) => i.level === 'expired' || i.level === 'critical').map((i) => (
                <button type="button" key={i.contract_id} className={`block text-start text-sm hover:underline ${levelTone(i.level)}`} data-testid={`cl-alert-${i.contract_ref}`}
                  onClick={() => setSelectedId(i.contract_id)}>
                  {i.contract_ref} — {i.title_en} — {t(`cl.level_${i.level}`)} ({i.days_to_expiry ?? '—'} {t('cl.days')})
                </button>
              ))}
            </section>
          )}

          {showCreate && (
            <section className="card space-y-3 p-4" data-testid="cl-create">
              <h2 className="font-bold">{t('cl.new_title')}</h2>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block text-sm font-semibold">{t('cl.ref')}
                  <input className="input mt-1 font-normal" data-testid="cl-f-ref" value={create.contract_ref} onChange={(e) => setCreate({ ...create, contract_ref: e.target.value })}  {...fieldAria(errs, '/contract_ref')}/>{err('/contract_ref')}</label>
                <label className="block text-sm font-semibold">{t('cl.title_en')}
                  <input className="input mt-1 font-normal" data-testid="cl-f-title" value={create.title_en} onChange={(e) => setCreate({ ...create, title_en: e.target.value })}  {...fieldAria(errs, '/title_en')}/>{err('/title_en')}</label>
                <label className="block text-sm font-semibold">{t('cl.title_ar')}
                  <input className="input mt-1 font-normal" data-testid="cl-f-title-ar" value={create.title_ar} onChange={(e) => setCreate({ ...create, title_ar: e.target.value })} /></label>
                <label className="block text-sm font-semibold">{t('cl.project_label')}
                  <input className="input mt-1 font-normal" data-testid="cl-f-project" value={create.project_label} onChange={(e) => setCreate({ ...create, project_label: e.target.value })} /></label>
                <label className="block text-sm font-semibold">{t('cl.value')}
                  <input type="number" min={0} className="input mt-1 font-normal" data-testid="cl-f-value" value={create.contract_value ?? ''} onChange={(e) => setCreate({ ...create, contract_value: num(e.target.value) })}  {...fieldAria(errs, '/contract_value')}/>{err('/contract_value')}</label>
                <label className="block text-sm font-semibold">{t('cl.currency')}
                  <input className="input mt-1 font-normal" data-testid="cl-f-currency" placeholder="LYD" value={create.currency} onChange={(e) => setCreate({ ...create, currency: e.target.value.toUpperCase() })}  {...fieldAria(errs, '/currency')}/>{err('/currency')}</label>
                <label className="block text-sm font-semibold">{t('cl.start_date')}
                  <input type="date" className="input mt-1 font-normal" data-testid="cl-f-start" value={create.start_date} onChange={(e) => setCreate({ ...create, start_date: e.target.value })} /></label>
                <label className="block text-sm font-semibold">{t('cl.end_date')}
                  <input type="date" className="input mt-1 font-normal" data-testid="cl-f-end" value={create.end_date} onChange={(e) => setCreate({ ...create, end_date: e.target.value })}  {...fieldAria(errs, '/end_date')}/>{err('/end_date')}</label>
                <label className="block text-sm font-semibold">{t('cl.site_id')}
                  <input className="input mt-1 font-normal" data-testid="cl-f-site" placeholder={t('cl.id_hint')} value={create.site_id} onChange={(e) => setCreate({ ...create, site_id: e.target.value })}  {...fieldAria(errs, '/site_id')}/>{err('/site_id')}</label>
                <label className="block text-sm font-semibold">{t('cl.contractor_record_id')}
                  <input className="input mt-1 font-normal" data-testid="cl-f-contractor" placeholder={t('cl.id_hint')} value={create.contractor_record_id} onChange={(e) => setCreate({ ...create, contractor_record_id: e.target.value })}  {...fieldAria(errs, '/contractor_record_id')}/>{err('/contractor_record_id')}</label>
                <label className="block text-sm font-semibold">{t('cl.advance_amount')}
                  <input type="number" min={0} className="input mt-1 font-normal" data-testid="cl-f-advance" value={create.advance_amount ?? ''} onChange={(e) => setCreate({ ...create, advance_amount: num(e.target.value) })} /></label>
                <label className="block text-sm font-semibold">{t('cl.advance_record_id')}
                  <input className="input mt-1 font-normal" data-testid="cl-f-advance-record" placeholder={t('cl.id_hint')} value={create.advance_record_id} onChange={(e) => setCreate({ ...create, advance_record_id: e.target.value })}  {...fieldAria(errs, '/advance_record_id')}/>{err('/advance_record_id')}</label>
              </div>
              <p className="text-xs text-mute">{t('cl.links_note')}</p>
              <button type="button" className="btn btn-accent" data-testid="cl-create-save" disabled={!create.contract_ref.trim() || !create.title_en.trim() || doCreate.isPending} onClick={submitCreate}>{t('common.save')}</button>
              {anyError && <p role="alert" className="text-sm text-lateInk">{errText(anyError.error, t)}</p>}
            </section>
          )}

          <section className="card space-y-3 p-4">
            <div className="flex flex-wrap gap-2">
              <label className="text-sm">{t('cl.filter_state')}
                <Select className="input ms-1" data-testid="cl-filter-state" value={state} onChange={(e) => setState(e.target.value)}>
                  <option value="">{t('cl.all')}</option>
                  {CONTRACT_STATES.map((s) => <option key={s} value={s}>{t(`cl.state_${s}`)}</option>)}
                </Select></label>
              <label className="text-sm">{t('cl.filter_search')}
                <input className="input ms-1" data-testid="cl-filter-search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
              <label className="flex items-center gap-1 text-sm">
                <input type="checkbox" data-testid="cl-filter-expiring" checked={expiring} onChange={(e) => setExpiring(e.target.checked)} />{t('cl.expiring_only')}
              </label>
            </div>
            <div className="text-sm">
              <div className="grid grid-cols-8 gap-2 text-start text-mute">
                <span>{t('cl.ref')}</span><span>{t('cl.title_en')}</span><span>{t('cl.contractor')}</span><span>{t('cl.site')}</span>
                <span>{t('cl.value')}</span><span>{t('cl.end_date')}</span><span>{t('cl.days_left')}</span><span>{t('cl.state')}</span>
              </div>
              <ul>
                {list.data.items.map((c) => (
                  <li key={c.id} className="grid grid-cols-8 gap-2 border-t py-1">
                    <span><button type="button" className="font-semibold hover:underline" data-testid={`cl-open-${c.contract_ref}`} onClick={() => setSelectedId(c.id)}>{c.contract_ref}</button></span>
                    <span>{c.title_en}</span>
                    <span>{c.contractor_name ?? '—'}</span>
                    <span>{c.site_name ?? '—'}</span>
                    <span>{c.contract_value.toLocaleString()} {c.currency}</span>
                    <span>{c.end_date ?? '—'}</span>
                    <span className={c.days_to_expiry !== null && c.days_to_expiry <= 14 ? 'text-lateInk' : ''}>{c.days_to_expiry ?? '—'}</span>
                    <span>{t(`cl.state_${c.state}`)}</span>
                  </li>
                ))}
                {list.data.items.length === 0 && <li className="py-3 text-mute">{t('cl.empty')}</li>}
              </ul>
            </div>
            <p className="text-xs text-mute">{t('cl.count', { count: list.data.total })}</p>
          </section>
        </>
      )}

      {selectedId && (
        <section className="card space-y-4 p-4" data-testid="cl-detail">
          {!d ? <QueryFallback queries={[detail]} /> : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="font-bold">{d.contract_ref} — {d.title_en}</h2>
                  <p className="text-sm text-mute">{t(`cl.state_${d.state}`)} · {t('cl.version', { version: d.version })} · {t('cl.amendments_count', { count: d.current_amendment_no })}</p>
                  {d.closure_reason && <p className="text-sm">{t('cl.closure_reason', { reason: d.closure_reason })}</p>}
                </div>
                <button type="button" className="btn" data-testid="cl-detail-close" onClick={() => setSelectedId(null)}>{t('common.close')}</button>
              </div>
              <dl className="grid gap-2 text-sm sm:grid-cols-3">
                <div><dt className="text-mute">{t('cl.contractor')}</dt><dd>{d.contractor?.name ?? '—'}{d.contractor?.team_name ? ` (${d.contractor.team_name})` : ''}</dd></div>
                <div><dt className="text-mute">{t('cl.site')}</dt><dd>{d.site ? `${d.site.name} (${d.site.site_code})` : '—'}</dd></div>
                <div><dt className="text-mute">{t('cl.project_label')}</dt><dd>{d.project_label ?? '—'}</dd></div>
                <div><dt className="text-mute">{t('cl.value')}</dt><dd>{d.contract_value.toLocaleString()} {d.currency}</dd></div>
                <div><dt className="text-mute">{t('cl.advance_amount')}</dt><dd>{d.advance_amount.toLocaleString()} {d.currency}{d.advance ? ` · ${t('cl.advance_open', { amount: (d.advance.open_balance ?? 0).toLocaleString() })}` : ''}</dd></div>
                <div><dt className="text-mute">{t('cl.dates')}</dt><dd>{d.start_date ?? '—'} → {d.end_date ?? '—'}</dd></div>
                <div><dt className="text-mute">{t('cl.renewal_due_date')}</dt><dd>{d.renewal_due_date ?? '—'}{d.auto_renewal ? ` · ${t('cl.auto_renewal')}` : ''}</dd></div>
                <div><dt className="text-mute">{t('cl.days_left')}</dt><dd>{d.days_to_expiry ?? '—'}</dd></div>
              </dl>

              {actions.length > 0 && (
                <div className="space-y-2 border-t pt-3">
                  <label className="block text-sm font-semibold">{t('cl.reason')}
                    <input className="input mt-1 font-normal" data-testid="cl-reason" value={reason} onChange={(e) => setReason(e.target.value)}  {...fieldAria(errs, '/reason')}/>{err('/reason')}</label>
                  <div className="flex flex-wrap gap-2">
                    {actions.map((a) => (
                      <button type="button" key={a.to} className="btn" data-testid={`cl-move-${a.to}`} disabled={doTransition.isPending}
                        onClick={() => move(a.to, a.closure)}>{t(a.label)}</button>
                    ))}
                    {d.state === 'active' && (
                      <button type="button" className="btn" data-testid="cl-start-renewal" disabled={doStartRenewal.isPending}
                        onClick={() => doStartRenewal.mutate({ id: d.id, reason: reason || undefined }, { onSuccess: () => { toast(t('cl.renewal_started')); setReason(''); } })}>{t('cl.start_renewal')}</button>
                    )}
                    {d.state === 'expired' && (
                      <button type="button" className="btn" data-testid="cl-start-renewal" disabled={doStartRenewal.isPending}
                        onClick={() => doStartRenewal.mutate({ id: d.id, reason: reason || undefined }, { onSuccess: () => { toast(t('cl.renewal_started')); setReason(''); } })}>{t('cl.start_renewal')}</button>
                    )}
                  </div>
                  {d.state === 'renewal_pending' && (
                    <div className="flex flex-wrap items-end gap-2 border-t pt-3">
                      <label className="block text-sm font-semibold">{t('cl.new_end_date')}
                        <input type="date" className="input mt-1 font-normal" data-testid="cl-renewal-end" value={renewal.new_end_date} onChange={(e) => setRenewal({ ...renewal, new_end_date: e.target.value })}  {...fieldAria(errs, '/new_end_date')}/>{err('/new_end_date')}</label>
                      <label className="block text-sm font-semibold">{t('cl.value_delta')}
                        <input type="number" className="input mt-1 font-normal" data-testid="cl-renewal-delta" value={renewal.value_delta} onChange={(e) => setRenewal({ ...renewal, value_delta: e.target.value })} /></label>
                      <button type="button" className="btn btn-accent" data-testid="cl-complete-renewal" disabled={!renewal.new_end_date || doCompleteRenewal.isPending}
                        onClick={() => doCompleteRenewal.mutate(
                          { id: d.id, body: { new_end_date: renewal.new_end_date, value_delta: num(renewal.value_delta), reason: renewal.reason || reason || undefined } },
                          { onSuccess: () => { toast(t('cl.renewal_completed')); setRenewal({ new_end_date: '', value_delta: '', reason: '' }); } },
                        )}>{t('cl.complete_renewal')}</button>
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2 border-t pt-3">
                <h3 className="font-bold">{t('cl.amendments_title')}</h3>
                {d.amendments.length === 0 && <p className="text-sm text-mute">{t('cl.no_amendments')}</p>}
                {d.amendments.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`cl-amend-${a.amendment_no}`}>
                    <span className="font-semibold">#{a.amendment_no}</span><span>{a.title}</span>
                    <span className="text-mute">{t(`cl.amend_type_${a.amendment_type}`)} · {a.value_delta > 0 ? '+' : ''}{a.value_delta.toLocaleString()} · {t(`cl.amend_status_${a.status}`)}</span>
                    {a.new_end_date && <span className="text-mute">→ {a.new_end_date}</span>}
                    {a.status === 'draft' && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`cl-amend-approve-${a.amendment_no}`} onClick={() => doApprove.mutate({ id: d.id, amendmentId: a.id })}>{t('cl.approve')}</button>}
                    {a.status === 'draft' && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`cl-amend-reject-${a.amendment_no}`} onClick={() => doReject.mutate({ id: d.id, amendmentId: a.id, reason: reason || undefined })}>{t('cl.reject')}</button>}
                    {(a.status === 'draft' || a.status === 'approved') && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`cl-amend-apply-${a.amendment_no}`} onClick={() => doApply.mutate({ id: d.id, amendmentId: a.id }, { onSuccess: () => toast(t('cl.amendment_applied')) })}>{t('cl.apply')}</button>}
                  </div>
                ))}
                {['awarded', 'active', 'suspended', 'renewal_pending'].includes(d.state) && (
                  <div className="grid gap-2 sm:grid-cols-4">
                    <label className="block text-sm font-semibold">{t('cl.amend_type')}
                      <Select className="input mt-1 font-normal" data-testid="cl-amend-type" value={amend.amendment_type} onChange={(e) => setAmend({ ...amend, amendment_type: e.target.value as AmendmentBody['amendment_type'] })}>
                        {(['scope', 'value', 'time', 'parties', 'other'] as const).map((k) => <option key={k} value={k}>{t(`cl.amend_type_${k}`)}</option>)}
                      </Select></label>
                    <label className="block text-sm font-semibold">{t('cl.amend_title')}
                      <input className="input mt-1 font-normal" data-testid="cl-amend-title" value={amend.title} onChange={(e) => setAmend({ ...amend, title: e.target.value })}  {...fieldAria(errs, '/title')}/>{err('/title')}</label>
                    <label className="block text-sm font-semibold">{t('cl.value_delta')}
                      <input type="number" className="input mt-1 font-normal" data-testid="cl-amend-delta" value={amend.value_delta ?? ''} onChange={(e) => setAmend({ ...amend, value_delta: num(e.target.value) })} /></label>
                    <label className="block text-sm font-semibold">{t('cl.new_end_date')}
                      <input type="date" className="input mt-1 font-normal" data-testid="cl-amend-end" value={amend.new_end_date} onChange={(e) => setAmend({ ...amend, new_end_date: e.target.value })} /></label>
                    <button type="button" className="btn self-end" data-testid="cl-amend-add" disabled={!amend.title.trim() || doAddAmend.isPending}
                      onClick={() => doAddAmend.mutate({ id: d.id, body: { ...amend, reason: amend.reason || reason || undefined } }, { onSuccess: () => { toast(t('cl.amendment_added')); setAmend(EMPTY_AMEND); } })}>{t('cl.amend_add')}</button>
                  </div>
                )}
              </div>

              <div className="space-y-1 border-t pt-3">
                <h3 className="font-bold">{t('cl.history_title')}</h3>
                {d.events.length === 0 && <p className="text-sm text-mute">{t('cl.no_events')}</p>}
                {d.events.map((e) => (
                  <p key={e.id} className="text-sm"><span className="text-mute">{e.created_at.slice(0, 10)}</span> — {t(`cl.event_${e.event_type}`, { defaultValue: e.event_type })}</p>
                ))}
              </div>
            </>
          )}
        </section>
      )}
      {enabled && <SiteEsgAssetSection />}
    </div>
  );
}

/**
 * Site ESG and asset lifecycle (migration 10948) on the contract lifecycle page: the assessments and
 * assets inside the caller's regions and projects, with add forms (reason required, audited). While
 * the pack is off it shows where an admin activates it and asks for no records.
 */
function SiteEsgAssetSection() {
  const { t } = useTranslation();
  const toast = useToast();
  const settings = useSiteEsgAssetSettings();
  const on = settings.data?.settings.enabled === true;
  const pack = useSiteEsgAsset(on);
  const save = useSaveSiteEsgAsset();
  const [assessment, setAssessment] = useState({ code: '', site_ref: '', period: '', title_en: '', title_ar: '', reason: '' });
  const [asset, setAsset] = useState({ code: '', asset_ref: '', site_ref: '', title_en: '', title_ar: '', reason: '' });
  if (settings.isError) return (
    <section className="card space-y-2 p-4" data-testid="esg-section">
      <h2 className="font-bold">{t('cl.esg_title')}</h2>
      <p role="alert" className="text-sm text-lateInk">{errText(settings.error, t)}</p>
    </section>
  );
  if (!settings.data) return <QueryFallback queries={[settings]} />;
  if (!on) return (
    <section className="card space-y-2 p-4" data-testid="esg-section">
      <h2 className="font-bold">{t('cl.esg_title')}</h2>
      <p className="text-sm text-mute" data-testid="esg-off">{t('cl.esg_off')}</p>
    </section>
  );
  const field = (label: string, testid: string, value: string, set: (v: string) => void) => (
    <label className="block text-sm font-semibold">{label}
      <input className="input mt-1 font-normal" data-testid={testid} value={value} onChange={(e) => set(e.target.value)} /></label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="esg-section">
      <div><h2 className="font-bold">{t('cl.esg_title')}</h2><p className="text-sm text-mute">{t('cl.esg_note')}</p></div>
      {pack.isError ? <p role="alert" className="text-sm text-lateInk">{errText(pack.error, t)}</p>
        : !pack.data ? <QueryFallback queries={[pack]} /> : (
        <>
          <div className="space-y-1">
            <h3 className="font-bold">{t('cl.esg_assessments')}</h3>
            {pack.data.site_esg_assessments.length === 0 && <p className="text-sm text-mute">{t('cl.esg_empty')}</p>}
            {pack.data.site_esg_assessments.map((r) => (
              <p key={r.id} className="text-sm" data-testid={`esg-assessment-${r.code}`}>
                <span className="font-semibold">{r.code}</span> — {r.title_en} · {r.site_ref} · {r.period} · {r.status}
              </p>
            ))}
          </div>
          <div className="space-y-1">
            <h3 className="font-bold">{t('cl.esg_assets')}</h3>
            {pack.data.asset_lifecycles.length === 0 && <p className="text-sm text-mute">{t('cl.esg_empty')}</p>}
            {pack.data.asset_lifecycles.map((r) => (
              <p key={r.id} className="text-sm" data-testid={`esg-asset-${r.code}`}>
                <span className="font-semibold">{r.code}</span> — {r.title_en} · {r.asset_ref} · {r.site_ref ?? ''} · {r.status}
              </p>
            ))}
          </div>
        </>
      )}
      {save.isError && <p role="alert" className="text-sm text-lateInk">{errText(save.error, t)}</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        {field(t('cl.esg_code'), 'esg-a-code', assessment.code, (v) => setAssessment({ ...assessment, code: v }))}
        {field(t('cl.esg_site_ref'), 'esg-a-site', assessment.site_ref, (v) => setAssessment({ ...assessment, site_ref: v }))}
        {field(t('cl.esg_period'), 'esg-a-period', assessment.period, (v) => setAssessment({ ...assessment, period: v }))}
        {field(t('cl.esg_title_en'), 'esg-a-title', assessment.title_en, (v) => setAssessment({ ...assessment, title_en: v }))}
        {field(t('cl.esg_title_ar'), 'esg-a-title-ar', assessment.title_ar, (v) => setAssessment({ ...assessment, title_ar: v }))}
        {field(t('cl.esg_reason'), 'esg-a-reason', assessment.reason, (v) => setAssessment({ ...assessment, reason: v }))}
        <button type="button" className="btn self-end" data-testid="esg-a-add"
          disabled={!assessment.code.trim() || !assessment.site_ref.trim() || !assessment.period.trim() || !assessment.title_en.trim() || assessment.reason.trim().length < 3 || save.isPending}
          onClick={() => save.mutate(
            { kind: 'site_esg_assessment', record: { code: assessment.code, site_ref: assessment.site_ref, period: assessment.period, title_en: assessment.title_en, title_ar: assessment.title_ar || undefined }, reason: assessment.reason },
            { onSuccess: () => { toast(t('cl.esg_saved')); setAssessment({ code: '', site_ref: '', period: '', title_en: '', title_ar: '', reason: '' }); } },
          )}>{t('cl.esg_add_assessment')}</button>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {field(t('cl.esg_code'), 'esg-b-code', asset.code, (v) => setAsset({ ...asset, code: v }))}
        {field(t('cl.esg_asset_ref'), 'esg-b-asset', asset.asset_ref, (v) => setAsset({ ...asset, asset_ref: v }))}
        {field(t('cl.esg_site_ref'), 'esg-b-site', asset.site_ref, (v) => setAsset({ ...asset, site_ref: v }))}
        {field(t('cl.esg_title_en'), 'esg-b-title', asset.title_en, (v) => setAsset({ ...asset, title_en: v }))}
        {field(t('cl.esg_title_ar'), 'esg-b-title-ar', asset.title_ar, (v) => setAsset({ ...asset, title_ar: v }))}
        {field(t('cl.esg_reason'), 'esg-b-reason', asset.reason, (v) => setAsset({ ...asset, reason: v }))}
        <button type="button" className="btn self-end" data-testid="esg-b-add"
          disabled={!asset.code.trim() || !asset.asset_ref.trim() || !asset.site_ref.trim() || !asset.title_en.trim() || asset.reason.trim().length < 3 || save.isPending}
          onClick={() => save.mutate(
            { kind: 'asset_lifecycle', record: { code: asset.code, asset_ref: asset.asset_ref, site_ref: asset.site_ref, title_en: asset.title_en, title_ar: asset.title_ar || undefined }, reason: asset.reason },
            { onSuccess: () => { toast(t('cl.esg_saved')); setAsset({ code: '', asset_ref: '', site_ref: '', title_en: '', title_ar: '', reason: '' }); } },
          )}>{t('cl.esg_add_asset')}</button>
      </div>
    </section>
  );
}
