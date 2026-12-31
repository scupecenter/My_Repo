import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

type Row = Record<string, unknown>;
interface Compare {
  sealed: boolean;
  bids: Row[];
  lines: Array<Row & { prices?: Row[] }>;
}

/**
 * DOM-25 Bids tab on the tender record: invite, sealed bid submit by
 * portal or manual with BOQ lines, two-person opening, comparison grid
 * by BOQ line with lowest and outlier marks, technical and price score,
 * vendor scorecard value, award PO draft and the 3-way match.
 */
export function TenderBidsPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const tenderId = form.tender_id ?? '';
  const compare = useQuery({
    queryKey: ['tender-bids', tenderId], retry: false,
    enabled: tenderId.length >= 36,
    queryFn: () => api.get<Compare>(`/tenders/${tenderId}/bids/compare`),
  });
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['tender-bids'] });
    void qc.invalidateQueries({ queryKey: ['tendering'] });
  };
  const post = useMutation({
    mutationFn: ({ path, body }: { path: string; body: Row }) =>
      api.post(path, { body: { ...body, reason } }),
    onSettled: invalidate,
  });
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const field = (key: string, type = 'text') => (
    <label key={key} className="block text-sm">
      {t(`dom25.${key}`)}
      <input type={type} className="input mt-1 w-full" data-testid={`dom25-f-${key}`}
        value={form[key] ?? ''} onChange={(e) => set(key, e.target.value)} />
    </label>
  );
  const lines = (): Row[] => {
    try {
      const parsed = JSON.parse(form.lines_json || '[]') as Row[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  return (
    <section className="card space-y-3 p-4" data-testid="dom25-tender-bids">
      <h3 className="font-semibold">{t('dom25.title')}</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        {field('tender_id')}{field('party_id')}{field('channel')}
        {field('closing_date', 'date')}{field('currency')}
        {field('opener_one')}{field('opener_two')}
        {field('bid_id')}{field('supplier_party_id')}
        {field('contract_start', 'date')}{field('contract_end', 'date')}
        {field('po_draft_id')}{field('receipt_amount', 'number')}
        {field('invoice_amount', 'number')}
      </div>
      <label className="block text-sm">
        {t('dom25.lines_json')}
        <textarea className="input mt-1 w-full" data-testid="dom25-lines"
          value={form.lines_json ?? ''}
          onChange={(e) => set('lines_json', e.target.value)} />
      </label>
      <label className="block text-sm">
        {t('dom25.reason')}
        <input className="input mt-1 w-full" data-testid="dom25-reason"
          value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="dom25-invite"
          disabled={reason.trim().length < 3 || post.isPending}
          onClick={() => post.mutate({
            path: `/tenders/${tenderId}/invites`,
            body: {
              party_id: form.party_id, channel: form.channel || 'portal',
              closing_date: form.closing_date,
            },
          })}>{t('dom25.invite')}</button>
        <button type="button" className="btn" data-testid="dom25-submit-bid"
          disabled={reason.trim().length < 3 || post.isPending}
          onClick={() => post.mutate({
            path: `/tenders/${tenderId}/bids`,
            body: {
              party_id: form.party_id, channel: form.channel || 'portal',
              closing_date: form.closing_date,
              currency: form.currency || 'LYD', lines: lines(),
            },
          })}>{t('dom25.submit_bid')}</button>
        <button type="button" className="btn" data-testid="dom25-open-bids"
          disabled={reason.trim().length < 3 || post.isPending}
          onClick={() => post.mutate({
            path: `/tenders/${tenderId}/bids/open`,
            body: { opener_one: form.opener_one, opener_two: form.opener_two },
          })}>{t('dom25.open_bids')}</button>
        <button type="button" className="btn" data-testid="dom25-po-draft"
          disabled={reason.trim().length < 3 || post.isPending}
          onClick={() => post.mutate({
            path: `/tenders/${tenderId}/po-draft`,
            body: {
              bid_id: form.bid_id || undefined,
              supplier_party_id: form.supplier_party_id,
              currency: form.currency || 'LYD',
              contract_start: form.contract_start || undefined,
              contract_end: form.contract_end || undefined,
            },
          })}>{t('dom25.po_draft')}</button>
        <button type="button" className="btn" data-testid="dom25-match"
          disabled={reason.trim().length < 3 || post.isPending}
          onClick={() => post.mutate({
            path: `/tenders/${tenderId}/three-way-match`,
            body: {
              po_draft_id: form.po_draft_id,
              receipt_amount: form.receipt_amount
                ? Number(form.receipt_amount) : undefined,
              invoice_amount: form.invoice_amount
                ? Number(form.invoice_amount) : undefined,
            },
          })}>{t('dom25.match')}</button>
      </div>
      {compare.data && (
        <div className="space-y-2 text-sm" data-testid="dom25-compare">
          <p>{compare.data.sealed ? t('dom25.sealed') : t('dom25.opened')}</p>
          <ul className="space-y-1">
            {compare.data.bids.map((b) => (
              <li key={String(b.bid_id)}>
                {String(b.party_id)} · {t('dom25.total')}{' '}
                {b.total == null ? t('dom25.sealed') : String(b.total)}{' '}
                {String(b.currency)} · {t('dom25.technical')}{' '}
                {String(b.technical_score ?? '—')} · {t('dom25.scorecard')}{' '}
                {String(b.vendor_scorecard_value ?? '—')}
              </li>
            ))}
          </ul>
          <ul className="space-y-1" data-testid="dom25-grid">
            {compare.data.lines.map((l) => (
              <li key={String(l.item_text)}>
                {String(l.item_text)} · {t('dom25.lowest')}{' '}
                {String(l.lowest_price)} · {(l.prices ?? []).map((p) => (
                  `${String(p.party_id)}: ${String(p.unit_price)}`
                  + `${p.is_lowest ? ` (${t('dom25.lowest')})` : ''}`
                  + `${p.is_outlier ? ` (${t('dom25.outlier')})` : ''}`
                )).join(' · ')}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
