import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Landmark } from 'lucide-react';
import type { ApiError } from '@/api/client';
import { usePmoLedger, useSavePmoLedgerSettings, useCreatePmoAccount, useSetPmoAllocation, useAddPmoEntry } from '@/api/pmoLedger';
import { QueryFallback } from '@/components/States';
import { SwitchRow } from '@/components/SwitchRow';
import { useToast } from '@/components/Toast';

const errText = (e: ApiError | null | undefined) =>
  e ? (e.problem?.errors?.map((x) => `${x.path}: ${x.message}`).join(' ') || e.problem?.detail || e.message) : '';

/**
 * Settings > PMO > Ledger: the PMO central hub ledger. PMO owns one stock of money and vehicles;
 * allocation to a project goes through a request against its ceiling; returns and settlements
 * restore the balance; the report by project is derived live. Enter data and activate here only.
 */
export function PmoLedgerSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePmoLedger();
  const save = useSavePmoLedgerSettings();
  const account = useCreatePmoAccount();
  const allocation = useSetPmoAllocation();
  const entry = useAddPmoEntry();
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [kind, setKind] = useState('money');
  const [projectId, setProjectId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [limit, setLimit] = useState('');
  const [amount, setAmount] = useState('');
  const [requestRef, setRequestRef] = useState('');
  const [entryKind, setEntryKind] = useState('inflow');
  if (!q.data) return <QueryFallback queries={[q]} testid="pmo-ledger-loading" />;
  const s = q.data;
  const busy = save.isPending || account.isPending || allocation.isPending || entry.isPending;
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); toast(t('pmoledger.saved')); } catch { /* shown below */ } };
  const err = errText((save.error || account.error || allocation.error || entry.error) as ApiError | null);
  return (
    <section className="card space-y-4 p-4" data-testid="page-pmo-ledger">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Landmark size={16} aria-hidden />{t('pmoledger.title')}</h2>
        <p className="text-sm text-mute">{t('pmoledger.note')}</p>
      </div>
      <label className="block text-sm font-semibold">{t('pmoledger.reason')}
        <input className="input mt-1 w-full font-normal" data-testid="pmo-ledger-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <SwitchRow label={t('pmoledger.enabled')} testid="pmo-ledger-enabled" checked={s.settings.enabled}
        onChange={(on) => void run(() => save.mutateAsync({ reason: reason.trim(), settings: { ...s.settings, enabled: on } }))} />
      <SwitchRow label={t('pmoledger.require_request')} testid="pmo-ledger-require-request" checked={s.settings.require_request}
        onChange={(on) => void run(() => save.mutateAsync({ reason: reason.trim(), settings: { ...s.settings, require_request: on } }))} />
      <fieldset className="space-y-2">
        <legend className="font-semibold">{t('pmoledger.stock')}</legend>
        <ul className="space-y-1 text-sm">
          {s.accounts.map((a) => (
            <li key={a.account_id} className="flex flex-wrap gap-2" data-testid={`pmo-ledger-account-${a.code}`}>
              <span className="mono">{a.kind}/{a.code}</span><span className="flex-1">{a.name}</span>
              <span data-testid={`pmo-ledger-balance-${a.code}`}>{a.balance} {a.currency ?? ''}</span>
            </li>
          ))}
          {s.accounts.length === 0 && <li className="text-mute" data-testid="pmo-ledger-empty">{t('pmoledger.empty')}</li>}
        </ul>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-semibold">{t('pmoledger.kind')}
            <select className="input mt-1 font-normal" data-testid="pmo-ledger-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="money">{t('pmoledger.money')}</option><option value="vehicle">{t('pmoledger.vehicle')}</option>
            </select></label>
          <label className="text-sm font-semibold">{t('pmoledger.code')}
            <input className="input mt-1 font-normal" data-testid="pmo-ledger-code" value={code} onChange={(e) => setCode(e.target.value)} /></label>
          <label className="text-sm font-semibold">{t('pmoledger.name')}
            <input className="input mt-1 font-normal" data-testid="pmo-ledger-name" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <button type="button" className="btn btn-primary" data-testid="pmo-ledger-account-create" disabled={busy || !code.trim() || !name.trim()}
            onClick={() => void run(async () => { await account.mutateAsync({ kind, code: code.trim(), name: name.trim(), currency: kind === 'money' ? 'LYD' : null }); setCode(''); setName(''); })}>
            {t('pmoledger.create_account')}</button>
        </div>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="font-semibold">{t('pmoledger.allocate')}</legend>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-semibold">{t('pmoledger.account')}
            <select className="input mt-1 font-normal" data-testid="pmo-ledger-account-select" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">—</option>
              {s.accounts.map((a) => <option key={a.account_id} value={a.account_id}>{a.kind}/{a.code}</option>)}
            </select></label>
          <label className="text-sm font-semibold">{t('pmoledger.project')}
            <input className="input mt-1 font-normal" data-testid="pmo-ledger-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} /></label>
          <label className="text-sm font-semibold">{t('pmoledger.limit')}
            <input className="input mt-1 font-normal" data-testid="pmo-ledger-limit" value={limit} onChange={(e) => setLimit(e.target.value)} /></label>
          <button type="button" className="btn" data-testid="pmo-ledger-allocation-save" disabled={busy || !accountId || !projectId.trim() || !limit || reason.trim().length < 3}
            onClick={() => void run(() => allocation.mutateAsync({ account_id: accountId, project_id: projectId.trim(), limit_amount: Number(limit), reason: reason.trim() }))}>
            {t('pmoledger.set_allocation')}</button>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-semibold">{t('pmoledger.entry_kind')}
            <select className="input mt-1 font-normal" data-testid="pmo-ledger-entry-kind" value={entryKind} onChange={(e) => setEntryKind(e.target.value)}>
              {['inflow', 'disburse', 'return', 'settle', 'vehicle_out', 'vehicle_in'].map((k) => <option key={k} value={k}>{k}</option>)}
            </select></label>
          <label className="text-sm font-semibold">{t('pmoledger.amount')}
            <input className="input mt-1 font-normal" data-testid="pmo-ledger-amount" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <label className="text-sm font-semibold">{t('pmoledger.request')}
            <input className="input mt-1 font-normal" data-testid="pmo-ledger-request" value={requestRef} onChange={(e) => setRequestRef(e.target.value)} /></label>
          <button type="button" className="btn btn-primary" data-testid="pmo-ledger-entry-add" disabled={busy || !accountId || !amount || reason.trim().length < 3}
            onClick={() => void run(async () => {
              await entry.mutateAsync({ account_id: accountId, project_id: projectId.trim() || null, request_ref: requestRef.trim() || null, entry_kind: entryKind, amount: Number(amount), reason: reason.trim() });
              setAmount(''); setRequestRef('');
            })}>{t('pmoledger.add_entry')}</button>
        </div>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="font-semibold">{t('pmoledger.report')}</legend>
        <ul className="space-y-1 text-sm">
          {s.project_report.map((r) => (
            <li key={`${r.project_id}-${r.code}`} className="flex flex-wrap gap-2" data-testid={`pmo-ledger-report-${r.code}`}>
              <span className="mono">{r.project_id}</span><span>{r.kind}/{r.code}</span>
              <span>{t('pmoledger.out')} {r.allocated_out}</span><span>{t('pmoledger.returned')} {r.returned}</span>
              <span>{t('pmoledger.remaining')} {r.remaining} {r.currency ?? ''}</span>
            </li>
          ))}
          {s.project_report.length === 0 && <li className="text-mute">{t('pmoledger.report_empty')}</li>}
        </ul>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="font-semibold">{t('pmoledger.open')}</legend>
        <ul className="space-y-1 text-sm">
          {(s.open_by_project ?? []).map((r) => (
            <li key={`${r.project_id}-${r.code}`} className="flex flex-wrap gap-2" data-testid={`pmo-ledger-open-${r.code}`}>
              <span className="mono">{r.project_id}</span><span>{r.kind}/{r.code}</span>
              <span>{t('pmoledger.open_amount')} {r.open_amount}</span><span>{t('pmoledger.remaining')} {r.remaining} {r.currency ?? ''}</span>
            </li>
          ))}
          {(s.open_by_project ?? []).length === 0 && <li className="text-mute">{t('pmoledger.open_empty')}</li>}
        </ul>
      </fieldset>
      {err && <p className="text-sm text-lateInk" role="alert" data-testid="pmo-ledger-error">{err}</p>}
    </section>
  );
}
