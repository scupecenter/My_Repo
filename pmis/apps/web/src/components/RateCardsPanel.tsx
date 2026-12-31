import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Dashboard {
  cards: Array<Record<string, unknown>>;
  flags: Array<Record<string, unknown>>;
  kpi: { active_cards: number; flagged_lines: number };
}

/** FEAT-13: rate cards used by BOQ, PO, automatic requests and variations. */
export function RateCardsPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>({});
  const [check, setCheck] = useState<Record<string, unknown> | null>(null);
  const q = useQuery({
    queryKey: ['rateCards'], retry: false,
    queryFn: () => api.get<Dashboard>('/warehouse/rate-cards'),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['rateCards'] });
  const save = useMutation({
    mutationFn: () => api.post('/warehouse/rate-cards', {
      body: {
        item_text: form.item_text, item_code: form.item_code || undefined,
        unit: form.unit || 'each', rate: Number(form.rate),
        currency: form.currency || 'LYD', region: form.region || undefined,
        min_qty: form.min_qty ? Number(form.min_qty) : 0,
        reason: 'Rate card maintained as the one price source',
      },
    }),
    onSettled: invalidate,
  });
  const sync = useMutation({
    mutationFn: () => api.post('/warehouse/rate-cards/sync-auto-pr',
      { body: { reason: 'Price automatic purchase requests from rate cards' } }),
    onSettled: invalidate,
  });
  const poCheck = useMutation({
    mutationFn: () => api.post<Record<string, unknown>>('/warehouse/rate-cards/po-line-check', {
      body: {
        kind: 'po_line', item_code: form.check_item_code,
        entered_rate: Number(form.entered_rate), qty: Number(form.qty || 1),
        reason: 'PO line price check against rate card',
      },
    }),
    onSuccess: (r) => setCheck(r),
    onSettled: invalidate,
  });
  if (!q.data) return null;
  const d = q.data;
  const field = (key: string, label: string) => (
    <label className="text-sm">{label}
      <input className="input ms-2" value={form[key] ?? ''} data-testid={`feat13-${key}`}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="feat13-rate-cards">
      <h3 className="font-semibold">{t('feat13.title')}</h3>
      <p className="text-sm text-mute">
        {t('feat13.kpi_line', { cards: d.kpi.active_cards, flagged: d.kpi.flagged_lines })}
      </p>
      <ul className="space-y-1 text-sm">
        {d.cards.slice(0, 100).map((c, i) => (
          <li key={String(c.id ?? i)}>
            {String(c.item_text)} · {String(c.item_code ?? '')} · {String(c.rate)}{' '}
            {String(c.currency)}/{String(c.unit)}
            {c.region ? ` · ${String(c.region)}` : ''}
            {Number(c.min_qty) > 0 ? ` · ${t('feat13.min_qty')} ${String(c.min_qty)}` : ''}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        {field('item_text', t('feat13.item'))}
        {field('item_code', t('feat13.item_code'))}
        {field('rate', t('feat13.rate'))}
        {field('currency', t('feat13.currency'))}
        {field('region', t('feat13.region'))}
        {field('min_qty', t('feat13.min_qty'))}
        <button type="button" className="btn" onClick={() => save.mutate()}>
          {t('feat13.save')}
        </button>
        <button type="button" className="btn" onClick={() => sync.mutate()}>
          {t('feat13.sync_auto_pr')}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {field('check_item_code', t('feat13.item_code'))}
        {field('entered_rate', t('feat13.entered_rate'))}
        {field('qty', t('feat13.qty'))}
        <button type="button" className="btn" onClick={() => poCheck.mutate()}>
          {t('feat13.po_check')}
        </button>
        {check && (
          <span className="text-sm" data-testid="feat13-check-result">
            {check.flagged
              ? t('feat13.flagged', { over: String(check.over_pct) })
              : t('feat13.within', { rate: String(check.card_rate ?? '—') })}
          </span>
        )}
      </div>
    </section>
  );
}
