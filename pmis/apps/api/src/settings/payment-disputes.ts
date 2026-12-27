/**
 * Native Stripe/PayPal dispute (chargeback) mapping (package 41). Pure:
 * provider payload in, one local dispute shape out. Amounts are minor units;
 * pagination is cursor-based with no 100-item ceiling (the caller pages
 * until next_cursor is null).
 */
type Json = Record<string, unknown>;
const obj = (v: unknown): Json =>
  (typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {}) as Json;
const arr = (v: unknown): Json[] =>
  (Array.isArray(v) ? v.filter((e) => typeof e === 'object' && e !== null) : []) as Json[];
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export type DisputeState = 'open' | 'under_review' | 'won' | 'lost' | 'accepted' | 'closed';

export function disputeStateOf(provider: string, data: Json): DisputeState {
  const raw = String(data.status ?? data.state ?? '').toLowerCase();
  if (raw === 'won') return 'won';
  if (raw === 'lost') return 'lost';
  if (['needs_response', 'warning_needs_response', 'open', 'inquiry'].includes(raw)) return 'open';
  if (['under_review', 'warning_under_review', 'waiting_for_buyer_response',
    'waiting_for_seller_response'].includes(raw)) return 'under_review';
  if (raw === 'charge_refunded' || raw === 'accepted') return 'accepted';
  if (['closed', 'resolved', 'warning_closed'].includes(raw)) return 'closed';
  const type = String(data.type ?? '').toLowerCase();
  if (type.endsWith('dispute.created') || type === 'customer.dispute.created') return 'open';
  if (type.endsWith('dispute.closed') || type === 'customer.dispute.resolved') return 'closed';
  void provider;
  return 'open';
}

export interface DisputeItem {
  id: string; state: DisputeState; amount_minor: number | null;
  currency: string; reason: string; charge_ref: string;
}

export function normaliseDisputePage(provider: string, payload: Json):
  { items: DisputeItem[]; next_cursor: string | null } {
  if (provider === 'stripe') {
    const items = arr(payload.data).map((d) => ({
      id: str(d.id),
      state: disputeStateOf(provider, d),
      amount_minor: typeof d.amount === 'number' ? d.amount : null,
      currency: str(d.currency).toUpperCase(),
      reason: str(d.reason),
      charge_ref: typeof d.charge === 'string' ? d.charge : str(obj(d.charge).id),
    })).filter((d) => d.id);
    return { items, next_cursor: payload.has_more === true && items.length
      ? items[items.length - 1]!.id : null };
  }
  if (provider === 'paypal') {
    const items = arr(payload.items).map((d) => {
      const amount = obj(d.dispute_amount);
      const tx = arr(d.disputed_transactions)[0] ?? {};
      const value = Number(amount.value ?? NaN);
      return {
        id: str(d.dispute_id),
        state: disputeStateOf(provider, d),
        amount_minor: Number.isFinite(value) ? Math.round(value * 100) : null,
        currency: str(amount.currency_code).toUpperCase(),
        reason: str(d.reason),
        charge_ref: str(tx.seller_transaction_id),
      };
    }).filter((d) => d.id);
    const next = arr(payload.links).find((l) => l.rel === 'next');
    const href = str(next?.href);
    const token = /[?&]next_page_token=([^&]+)/.exec(href)?.[1];
    return { items, next_cursor: token ? decodeURIComponent(token) : null };
  }
  throw new Error(`Disputes are native for Stripe and PayPal; ${provider} has no dispute API here.`);
}

/** The provider call that accepts a dispute or submits evidence for it. */
export function disputeRequest(provider: string, action: 'accept' | 'evidence',
  disputeId: string, evidenceText: string):
  { path: string; contentType: string; body: string } {
  const id = encodeURIComponent(disputeId);
  if (provider === 'stripe') {
    if (action === 'accept') {
      return { path: `/v1/disputes/${id}/close`, contentType: 'application/x-www-form-urlencoded', body: '' };
    }
    const form = new URLSearchParams({ 'evidence[uncategorized_text]': evidenceText.slice(0, 150_000) });
    return { path: `/v1/disputes/${id}`, contentType: 'application/x-www-form-urlencoded', body: form.toString() };
  }
  if (provider === 'paypal') {
    if (action === 'accept') {
      return { path: `/v1/customer/disputes/${id}/accept-claim`, contentType: 'application/json',
        body: JSON.stringify({ note: evidenceText.slice(0, 2000) || 'Accepted from Settings.' }) };
    }
    return { path: `/v1/customer/disputes/${id}/provide-evidence`, contentType: 'application/json',
      body: JSON.stringify({ evidences: [{ evidence_type: 'PROOF_OF_FULFILLMENT',
        notes: evidenceText.slice(0, 2000) }] }) };
  }
  throw new Error(`Disputes are native for Stripe and PayPal; ${provider} has no dispute API here.`);
}
