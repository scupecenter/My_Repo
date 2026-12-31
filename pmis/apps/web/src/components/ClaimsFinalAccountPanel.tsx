import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

type Row = Record<string, unknown>;
interface Pack {
  enabled: boolean;
  claims: Row[]; eot_notices: Row[]; delay_recovery: Row[];
  hse_events: Row[]; final_accounts: Row[]; notices: Row[];
  contract_totals: Row[];
}
const KINDS = ['claim', 'eot_notice', 'delay_recovery', 'hse_event', 'final_account'] as const;
type Kind = (typeof KINDS)[number];
const LIST_OF: Record<Kind, keyof Pack> = {
  claim: 'claims', eot_notice: 'eot_notices', delay_recovery: 'delay_recovery',
  hse_event: 'hse_events', final_account: 'final_accounts',
};

/**
 * DOM-26 "Claims and final account" tab on the contract lifecycle page:
 * list and form for claim, eot_notice, delay_recovery, hse_event and
 * final_account with a contract picker and document references, deadline
 * notices (14/7/1 days), approved EOT/claim amendment actions, the
 * handover-checklist gate and claims in contract totals. While the
 * construction pack is off it shows where an admin activates it.
 */
export function ClaimsFinalAccountPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [kind, setKind] = useState<Kind>('claim');
  const [form, setForm] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const q = useQuery({
    queryKey: ['claims-final-account'], retry: false,
    queryFn: () => api.get<Pack>('/construction/claims-final-account'),
  });
  const contracts = useQuery({
    queryKey: ['claims-final-account', 'contracts'], retry: false,
    queryFn: () => api.get<{ items: Row[] }>('/contract-lifecycle?limit=200'),
  });
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['claims-final-account'] });
  };
  const save = useMutation({
    mutationFn: () => api.post(`/construction/${kind}`, {
      body: {
        record: {
          code: form.code, title_en: form.title_en,
          title_ar: form.title_ar || undefined,
          contract_ref: form.contract_ref || undefined,
          project_ref: form.project_ref || undefined,
          event_date: form.event_date || undefined,
          notice_deadline: form.notice_deadline || undefined,
          response_deadline: form.response_deadline || undefined,
          final_account_due: form.final_account_due || undefined,
          due_date: form.due_date || undefined,
          amount: form.amount ? Number(form.amount) : undefined,
          days_requested: form.days_requested ? Number(form.days_requested) : undefined,
          delay_days: form.delay_days ? Number(form.delay_days) : undefined,
          document_refs: form.documents
            ? form.documents.split(',').map((s) => s.trim()).filter(Boolean)
            : [],
        },
        reason,
      },
    }),
    onSettled: invalidate,
  });
  const action = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api.post('/construction/claims-final-account/action', { body: { ...body, reason } }),
    onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const field = (key: string, type = 'text') => (
    <label key={key} className="block text-sm">
      {t(`dom26.${key}`)}
      <input type={type} className="input mt-1 w-full" data-testid={`dom26-f-${key}`}
        value={form[key] ?? ''} onChange={(e) => set(key, e.target.value)} />
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="dom26-claims-final-account">
      <h3 className="font-semibold">{t('dom26.title')}</h3>
      {!d.enabled && <p className="text-sm text-mute">{t('dom26.disabled')}</p>}
      {d.enabled && (
        <>
          <div className="flex flex-wrap gap-2">
            {KINDS.map((k) => (
              <button key={k} type="button" className="btn" data-testid={`dom26-tab-${k}`}
                onClick={() => setKind(k)}>{t(`dom26.kind_${k}`)}</button>
            ))}
          </div>
          <ul className="space-y-1 text-sm" data-testid="dom26-list">
            {(d[LIST_OF[kind]] as Row[]).map((r) => (
              <li key={String(r.id)} className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{String(r.code ?? '')}</span>
                <span>{String(r.title_en ?? '')}</span>
                <span className="text-mute">{String(r.status ?? '')}</span>
                <span className="text-mute">
                  {String(r.notice_deadline ?? r.final_account_due ?? r.due_date ?? '')}
                </span>
                {kind === 'eot_notice' && (
                  <button type="button" className="btn" data-testid={`dom26-approve-eot-${String(r.id)}`}
                    disabled={reason.trim().length < 3 || action.isPending}
                    onClick={() => action.mutate({ action: 'approve_eot', id: r.id })}>
                    {t('dom26.approve_eot')}
                  </button>
                )}
                {kind === 'claim' && (
                  <button type="button" className="btn" data-testid={`dom26-approve-claim-${String(r.id)}`}
                    disabled={reason.trim().length < 3 || action.isPending}
                    onClick={() => action.mutate({ action: 'approve_claim', id: r.id })}>
                    {t('dom26.approve_claim')}
                  </button>
                )}
                {kind === 'final_account' && (
                  <button type="button" className="btn" data-testid={`dom26-submit-fa-${String(r.id)}`}
                    disabled={reason.trim().length < 3 || action.isPending}
                    onClick={() => action.mutate({
                      action: 'submit_final_account', id: r.id,
                      handover_checklist: r.handover_checklist ?? {},
                    })}>
                    {t('dom26.submit_final')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <div className="grid gap-3 sm:grid-cols-3">
            {field('code')}{field('title_en')}{field('title_ar')}
            <label className="block text-sm">
              {t('dom26.contract_ref')}
              <select className="input mt-1 w-full" data-testid="dom26-f-contract_ref"
                value={form.contract_ref ?? ''} onChange={(e) => set('contract_ref', e.target.value)}>
                <option value="" />
                {(contracts.data?.items ?? []).map((c) => (
                  <option key={String(c.id)} value={String(c.contract_ref)}>
                    {String(c.contract_ref)} — {String(c.title_en ?? '')}
                  </option>
                ))}
              </select>
            </label>
            {field('project_ref')}{field('event_date', 'date')}
            {field('notice_deadline', 'date')}{field('response_deadline', 'date')}
            {field('final_account_due', 'date')}{field('due_date', 'date')}
            {field('amount', 'number')}{field('days_requested', 'number')}
            {field('delay_days', 'number')}{field('documents')}
          </div>
          <label className="block text-sm">
            {t('dom26.reason')}
            <input className="input mt-1 w-full" data-testid="dom26-reason"
              value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-accent" data-testid="dom26-save"
              disabled={!form.code?.trim() || !form.title_en?.trim()
                || reason.trim().length < 3 || save.isPending}
              onClick={() => save.mutate()}>{t('dom26.save')}</button>
            <button type="button" className="btn" data-testid="dom26-tick"
              disabled={action.isPending}
              onClick={() => action.mutate({ action: 'tick' })}>
              {t('dom26.tick')}
            </button>
          </div>
          <p className="text-sm" data-testid="dom26-notices">
            {t('dom26.notices', { count: d.notices.length })}
            {d.notices.map((n) => (
              <span key={String(n.id)} className="ms-2 text-mute">
                {String(n.kind)} {String(n.deadline_date)} (-{String(n.offset_days)})
              </span>
            ))}
          </p>
          <ul className="space-y-1 text-sm" data-testid="dom26-totals">
            {d.contract_totals.map((r) => (
              <li key={String(r.contract_ref)}>
                {t('dom26.total_line', {
                  contract: String(r.contract_ref),
                  approved: String(r.claims_approved),
                  amount: String(r.claims_amount),
                  awarded: String(r.claims_awarded),
                  days: String(r.days_awarded),
                })}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
