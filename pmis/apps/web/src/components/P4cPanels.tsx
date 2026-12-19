import { CheckCircle2, Clock, Eye, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { LabelPicker } from './LabelPicker';
import { useTranslation } from 'react-i18next';
import { useIssueRisks, useRiskIssues, useRiskCreateIssues, useDismantleOrders, useDismantleRns, useOrderReceipts, useWarehouseOrders, useAdvanceOptions, useInvoiceSuppliers, useRegisterLinkOptions, useRegisterLinkSuggest, useHlcLegacyMigration, useSetHlcPurchaseRequests, useOrderLines, useSaveOrderLines, type HlcLegacyMigration } from '@/api/p4c';
import type { RegisterRecord } from '@/api/types';
import { useWhItems } from '@/api/warehouse';
import { registerErrorMessage } from '@/lib/registerErrors';
import { errText, FormDialog } from './FormDialog';
import { useToast } from './Toast';

/**
 * Work package P4c (contract 0.12.11, migration 0063). The pieces of the register screens that the owner answers of 2026-11-04 add:
 *   - Q150: the HLC purchase requests an HLC record covers, and whether all are approved by HLC (C3);
 *   - Q114: the Procurement order a Dismantle part takes its contractor (FO / FT) from;
 *   - Q139: the one-time migration of the legacy HLC requests into Procurement drafts (preview, then run).
 */

/** Q150: the required requests, their HLC approval, and (L1 in entry) the choice of the requests the record covers. */
export function HlcPurchaseRequests({ record }: { record: RegisterRecord }) {
  const { t } = useTranslation();
  const toast = useToast();
  const set = useSetHlcPurchaseRequests();
  const pr = record.purchase_requests;
  const linkedNow = pr?.candidates.filter((c) => c.linked).map((c) => c.entity_id) ?? [];
  const [picked, setPicked] = useState<string[] | null>(null);
  if (!pr) return null;
  const editable = record.state === 'entry' && !!record.allowed_actions?.includes('edit');
  const cur = picked ?? linkedNow;
  const changed = picked !== null && (picked.length !== linkedNow.length || picked.some((x) => !linkedNow.includes(x)));
  const flip = (id: string) => setPicked(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  return (
    <section className="rounded-md border border-line p-3 text-sm" data-testid="reg-hlc-prs" aria-label={t('p4c.prs_title')}>
      <div className="mb-1 flex flex-wrap items-center gap-2 font-semibold">
        {t('p4c.prs_title')}
        {pr.complete
          ? <span className="chip bg-doneBg text-doneInk" data-testid="reg-hlc-prs-status" data-complete="true"><CheckCircle2 size={12} />{t('p4c.prs_complete', { date: pr.hlc_approval_date ?? '' })}</span>
          : <span className="chip bg-waitBg text-waitInk" data-testid="reg-hlc-prs-status" data-complete="false"><Clock size={12} />{t('p4c.prs_incomplete', { n: pr.approved_by_hlc, total: pr.required })}</span>}
      </div>
      <p className="text-mute" data-testid="reg-hlc-prs-mode">{pr.linked_explicitly ? t('p4c.prs_linked') : t('p4c.prs_all_submitted')}</p>
      {pr.items.length > 0 && (
        <ul className="mt-1 list-disc ps-5" data-testid="reg-hlc-prs-items">
          {pr.items.map((i) => (
            <li key={i.entity_id} data-testid={`reg-hlc-prs-item-${i.entity_id}`}>
              <span className="mono">{i.pr_no ?? '—'}</span>{' · '}
              {i.approved && i.hlc_approval_date ? t('registers.hlc_pr_approved', { date: i.hlc_approval_date }) : i.approved ? t('registers.hlc_pr_not_approved') : t(`regState.${i.state ?? 'entry'}`)}
            </li>
          ))}
        </ul>
      )}
      {editable && pr.candidates.length > 0 && (
        <fieldset className="mt-2 space-y-1" data-testid="reg-hlc-prs-picker">
          <legend className="text-mute">{t('p4c.prs_pick')}</legend>
          {pr.candidates.map((c) => (
            <label key={c.entity_id} className="flex items-center gap-2">
              <input type="checkbox" data-testid={`reg-hlc-prs-pick-${c.entity_id}`} checked={cur.includes(c.entity_id)} onChange={() => flip(c.entity_id)} />
              <span className="mono">{c.pr_no ?? '—'}</span>
              <span className="text-mute">{c.pr_date ?? ''}</span>
              {c.cancelled && <span className="chip bg-lateBg text-lateInk">{t('p4c.cancelled')}</span>}
            </label>
          ))}
          <button type="button" className="btn" data-testid="reg-hlc-prs-save" disabled={!changed || set.isPending}
            onClick={() => set.mutate({ record, ids: cur }, { onSuccess: () => { setPicked(null); toast(t('registers.saved')); }, onError: (e) => toast(registerErrorMessage(t, e), 'err') })}>
            {t('p4c.prs_save')}
          </button>
        </fieldset>
      )}
    </section>
  );
}

/** Q114: the Procurement order of an outsourced Dismantle part; the contractor shown is the order's. */
export function DismantleOrderSelect({ siteId, part, value, onChange, editable, invalid }: {
  siteId: string | null | undefined; part: string | null | undefined; value: unknown; onChange: (v: string | null) => void; editable: boolean; invalid?: boolean;
}) {
  const { t } = useTranslation();
  const q = useDismantleOrders(siteId, part);
  const items = q.data ?? [];
  const cur = typeof value === 'string' ? value : '';
  const chosen = items.find((i) => i.entity_id === cur);
  const label = (i: (typeof items)[number]) => `${i.po_wo_no ?? i.pr_no ?? i.entity_id.slice(0, 8)} · ${i.external_party?.name ?? t('p4c.no_contractor')}`;
  return (
    <div data-testid="reg-dismantle-order">
      {editable
        ? (
          <select id="reg-field-procurement_order_id" data-testid="reg-field-procurement_order_id" className="input" aria-invalid={invalid || undefined} value={cur}
            onChange={(e) => onChange(e.target.value || null)} disabled={!siteId || !part}>
            <option value="">{!siteId || !part ? t('p4c.order_site_first') : items.length ? t('registers.choose') : t('p4c.no_orders')}</option>
            {items.map((i) => <option key={i.entity_id} value={i.entity_id}>{label(i)}</option>)}
            {cur && !chosen && <option value={cur}>{cur.slice(0, 8)}</option>}
          </select>
        )
        : <div className="font-semibold" data-testid="reg-view-procurement_order_id">{chosen ? label(chosen) : cur ? cur.slice(0, 8) : '—'}</div>}
      {chosen && <p className="text-sm text-mute" data-testid="reg-dismantle-contractor">{t('p4c.contractor_from_order', { name: chosen.external_party?.name ?? t('p4c.no_contractor') })}</p>}
      {editable && items.length > 1 && !cur && <p className="text-sm text-waitInk" data-testid="reg-dismantle-choose">{t('p4c.order_choose', { count: items.length })}</p>}
    </div>
  );
}

/** 0321: the signed Warehouse RN that closes a Dismantle part (optional); the RN reference is then read from the RN. */
export function DismantleRnSelect({ siteId, part, value, onChange, editable, invalid }: {
  siteId: string | null | undefined; part: string | null | undefined; value: unknown; onChange: (v: string | null) => void; editable: boolean; invalid?: boolean;
}) {
  const { t } = useTranslation();
  const q = useDismantleRns(siteId, part, editable);
  const items = q.data ?? [];
  const cur = typeof value === 'string' ? value : '';
  const chosen = items.find((i) => i.entity_id === cur);
  const label = (i: (typeof items)[number]) => `${i.doc_no ?? i.entity_id.slice(0, 8)}${i.doc_date ? ` · ${i.doc_date}` : ''}`;
  return (
    <div data-testid="reg-dismantle-rn">
      {editable
        ? (
          <select id="reg-field-closing_rn_id" data-testid="reg-field-closing_rn_id" className="input" aria-invalid={invalid || undefined} value={cur}
            onChange={(e) => onChange(e.target.value || null)} disabled={!siteId || !part}>
            <option value="">{!siteId || !part ? t('p4c.order_site_first') : items.length ? t('p4c.rn_none') : t('p4c.rn_no_options')}</option>
            {items.map((i) => <option key={i.entity_id} value={i.entity_id}>{label(i)}</option>)}
            {cur && !chosen && <option value={cur}>{cur.slice(0, 8)}</option>}
          </select>
        )
        : <div className="font-semibold" data-testid="reg-view-closing_rn_id">{chosen ? label(chosen) : cur ? cur.slice(0, 8) : '—'}</div>}
      {cur && <p className="text-sm text-mute" data-testid="reg-dismantle-rn-ref">{t('p4c.rn_ref_from_rn')}</p>}
    </div>
  );
}

/** 0181: the Procurement order of a warehouse receipt (optional); PR No., PO / WO No. and the contractor shown below it come from the order. */
// C3-03 fill-on-pick: onPicked fires when an order is chosen so the record form can auto-fill from the linked order (same contract as RecordLinkSelect.onPicked in #2987). The RegisterDrawer wiring lands after #2982 + #2987 merge.
export function WarehouseOrderSelect({ siteId, value, onChange, onPicked, editable, invalid, registerKey = 'warehouse', field = 'procurement_order_id' }: {
  registerKey?: 'warehouse' | 'car_dispatcher' | 'financial_advances' | 'issues' | 'quality' | 'change_control' | 'invoices'; field?: string;
  siteId: string | null | undefined; value: unknown; onChange: (v: string | null) => void; onPicked?: (entityId: string) => void; editable: boolean; invalid?: boolean;
}) {
  const { t } = useTranslation();
  const q = useWarehouseOrders(siteId, editable, registerKey);
  const items = q.data ?? [];
  const cur = typeof value === 'string' ? value : '';
  const chosen = items.find((i) => i.entity_id === cur);
  const label = (i: (typeof items)[number]) => `${i.po_wo_no ?? i.pr_no ?? i.entity_id.slice(0, 8)} · ${i.external_party?.name ?? t('p4c.no_contractor')}`;
  return (
    <div data-testid="reg-warehouse-order">
      {editable
        ? (
          <select id={`reg-field-${field}`} data-testid={`reg-field-${field}`} className="input" aria-invalid={invalid || undefined} value={cur}
            onChange={(e) => { onChange(e.target.value || null); if (e.target.value) onPicked?.(e.target.value); }}>
            <option value="">{t('p4c.receipt_no_order')}</option>
            {items.map((i) => <option key={i.entity_id} value={i.entity_id}>{label(i)}</option>)}
            {cur && !chosen && <option value={cur}>{cur.slice(0, 8)}</option>}
          </select>
        )
        : <div className="font-semibold" data-testid={`reg-view-${field}`}>{chosen ? label(chosen) : cur ? cur.slice(0, 8) : '—'}</div>}
      <p className="text-sm text-mute">{t('p4c.receipt_order_hint')}</p>
    </div>
  );
}

/** D58: the advance an expense or settlement belongs to (`advance_id`), picked from the approved advances of the site. */
// C3-03 fill-on-pick: onPicked fires when an advance is chosen so the record form can auto-fill from the linked advance (same contract as RecordLinkSelect.onPicked in #2987). The RegisterDrawer wiring lands after #2982 + #2987 merge.
export function AdvanceSelect({ siteId, value, onChange, onPicked, editable, invalid }: { siteId: string | null | undefined; value: unknown; onChange: (v: string | null) => void; onPicked?: (entityId: string) => void; editable: boolean; invalid?: boolean }) {
  const { t } = useTranslation();
  const q = useAdvanceOptions(siteId, editable);
  const items = q.data ?? [];
  const cur = typeof value === 'string' ? value : '';
  const label = (i: (typeof items)[number]) => [i.po_wo_no ?? i.pr_no, i.advance_kind, i.disbursed_date].filter(Boolean).join(' · ') || i.entity_id.slice(0, 8);
  const chosen = items.find((i) => i.entity_id === cur);
  return (
    <div data-testid="reg-advance-select">
      {editable
        ? (
          <select id="reg-field-advance_id" data-testid="reg-field-advance_id" className="input" aria-invalid={invalid || undefined} value={cur} onChange={(e) => { onChange(e.target.value || null); if (e.target.value) onPicked?.(e.target.value); }}>
            <option value="">{t('p4c.advance_none')}</option>
            {items.map((i) => <option key={i.entity_id} value={i.entity_id}>{label(i)}</option>)}
            {cur && !chosen && <option value={cur}>{cur.slice(0, 8)}</option>}
          </select>
        )
        : <div className="font-semibold" data-testid="reg-view-advance_id">{chosen ? label(chosen) : cur ? cur.slice(0, 8) : '—'}</div>}
      <p className="text-sm text-mute">{t('p4c.advance_hint')}</p>
    </div>
  );
}

/** D58: the company of the Contractors list an invoice names as its supplier (`supplier_party_id`). */
export function SupplierSelect({ value, onChange, editable, invalid }: { value: unknown; onChange: (v: string | null) => void; editable: boolean; invalid?: boolean }) {
  const { t } = useTranslation();
  const q = useInvoiceSuppliers(editable);
  const items = q.data ?? [];
  const cur = typeof value === 'string' ? value : '';
  const chosen = items.find((i) => i.id === cur);
  return (
    <div data-testid="reg-supplier-select">
      {editable
        ? (
          <select id="reg-field-supplier_party_id" data-testid="reg-field-supplier_party_id" className="input" aria-invalid={invalid || undefined} value={cur} onChange={(e) => onChange(e.target.value || null)}>
            <option value="">{t('p4c.supplier_none')}</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            {cur && !chosen && <option value={cur}>{cur.slice(0, 8)}</option>}
          </select>
        )
        : <div className="font-semibold" data-testid="reg-view-supplier_party_id">{chosen ? chosen.name : cur ? cur.slice(0, 8) : '—'}</div>}
      <p className="text-sm text-mute">{t('p4c.supplier_hint')}</p>
    </div>
  );
}

/** 0181: the warehouse receipts against an approved Procurement order. */
export function OrderReceipts({ entityId }: { entityId: string }) {
  const { t } = useTranslation();
  const q = useOrderReceipts(entityId);
  const items = q.data ?? [];
  if (q.isError) return null;
  return (
    <section aria-labelledby="rs-receipts" data-testid="reg-section-receipts" className="space-y-2">
      <h3 id="rs-receipts" className="font-semibold">{t('p4c.receipts_title')}</h3>
      {items.length === 0
        ? <p className="text-sm text-mute" data-testid="reg-receipts-empty">{t('p4c.receipts_none')}</p>
        : (
          <ul className="space-y-1 text-sm" data-testid="reg-receipts">
            {items.map((r) => (
              <li key={r.record_id} className="flex flex-wrap gap-x-3" data-testid={`reg-receipt-${r.doc_no ?? r.record_id}`}>
                <span className="font-semibold">{r.doc_no ?? r.record_id.slice(0, 8)}</span>
                <span>{r.doc_date ?? ''}</span>
                <span className="text-mute">{r.movement_status ?? r.state}</span>
                <span>{t('p4c.receipts_qty', { lines: r.lines, qty: r.qty })}</span>
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}

/** 0322: the risk an Issue realises (optional picker). */
export function IssueRiskSelect({ value, onChange, editable, invalid }: { value: unknown; onChange: (v: string | null) => void; editable: boolean; invalid?: boolean }) {
  const { t } = useTranslation();
  const q = useIssueRisks(editable);
  const items = q.data ?? [];
  const cur = typeof value === 'string' ? value : '';
  const chosen = items.find((i) => i.entity_id === cur);
  const label = (i: (typeof items)[number]) => `${i.risk_id ?? i.entity_id.slice(0, 8)}${i.statement ? ` · ${i.statement}` : ''}`;
  return (
    <div data-testid="reg-issue-risk">
      {editable
        ? (
          <select id="reg-field-risk_entity_id" data-testid="reg-field-risk_entity_id" className="input" aria-invalid={invalid || undefined} value={cur} onChange={(e) => onChange(e.target.value || null)}>
            <option value="">{t('p4c.issue_no_risk')}</option>
            {items.map((i) => <option key={i.entity_id} value={i.entity_id}>{label(i)}</option>)}
            {cur && !chosen && <option value={cur}>{cur.slice(0, 8)}</option>}
          </select>
        )
        : <div className="font-semibold" data-testid="reg-view-risk_entity_id">{chosen ? label(chosen) : cur ? cur.slice(0, 8) : '—'}</div>}
    </div>
  );
}

/** 0322: the issues that came from a risk, on the risk page. */
export function RiskIssues({ entityId, materialized = false }: { entityId: string; materialized?: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useRiskIssues(entityId);
  const create = useRiskCreateIssues(entityId);
  const items = q.data ?? [];
  if (q.isError) return null;
  return (
    <section aria-labelledby="rs-risk-issues" data-testid="reg-section-risk-issues" className="space-y-2">
      <h3 id="rs-risk-issues" className="font-semibold">{t('p4c.risk_issues_title')}</h3>
      {materialized && (
        <div className="space-y-1">
          <button type="button" className="btn" data-testid="reg-risk-create-issue" disabled={create.isPending}
            onClick={() => create.mutate(undefined, { onSuccess: (r) => toast(t('p4c.risk_create_issue_done', { created: r.created.length, existing: r.existing.length })) })}>{t('p4c.risk_create_issue')}</button>
          <p className="text-xs text-mute">{t('p4c.risk_create_issue_hint')}</p>
          {create.isError && <p role="alert" className="text-sm text-late" data-testid="reg-risk-create-issue-error">{errText(create.error, t)}</p>}
        </div>
      )}
      {items.length === 0
        ? <p className="text-sm text-mute" data-testid="reg-risk-issues-empty">{t('p4c.risk_issues_none')}</p>
        : (
          <ul className="space-y-1 text-sm" data-testid="reg-risk-issues">
            {items.map((r) => (
              <li key={r.record_id} className="flex flex-wrap gap-x-3" data-testid={`reg-risk-issue-${r.record_id}`}>
                <span className="font-semibold">{r.pending_issue ?? r.record_id.slice(0, 8)}</span>
                <span>{r.raised_date ?? ''}</span>
                <span className="text-mute">{r.issue_status ?? r.state}</span>
                <LabelPicker kind="issue" refId={r.record_id} />
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}

/** Q139: preview, then run with a reason (the server asks for a step-up). */
export function HlcLegacyDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const run = useHlcLegacyMigration();
  const [preview, setPreview] = useState<HlcLegacyMigration | null>(null);
  const shown = run.data ?? preview;
  return (
    <FormDialog open={open} onClose={() => { setPreview(null); run.reset(); onClose(); }} testid="hlc-legacy" wide title={t('p4c.legacy_title')} submitLabel={t('p4c.legacy_run')}
      busy={run.isPending} disabled={!preview} error={run.isError ? errText(run.error, t) : null}
      onSubmit={(reason) => run.mutate({ dry_run: false, reason }, { onSuccess: (r) => toast(t('p4c.legacy_done', { count: r.counts.create })) })}>
      <p className="text-sm text-mute">{t('p4c.legacy_note')}</p>
      <button type="button" className="btn" data-testid="hlc-legacy-preview" disabled={run.isPending}
        onClick={() => run.mutate({ dry_run: true }, { onSuccess: (r) => { setPreview(r); } })}><Eye size={14} />{t('p4c.legacy_preview')}</button>
      {shown && (
        <div data-testid="hlc-legacy-result" data-dry-run={shown.dry_run ? 'true' : 'false'}>
          <p className="text-sm" data-testid="hlc-legacy-counts">{t('p4c.legacy_counts', { create: shown.counts.create, duplicate: shown.counts.duplicate, done: shown.counts.already_migrated })}</p>
          <ul className="max-h-60 overflow-y-auto text-sm">
            {shown.items.map((i) => (
              <li key={i.hlc_record_id} data-testid={`hlc-legacy-item-${i.hlc_record_id}`} data-outcome={i.outcome}>
                <span className="mono">{i.site_code ?? '—'}</span> · {i.request_no ?? '—'} · {i.request_date ?? '—'} · {t(`p4c.outcome_${i.outcome}`)}
                {i.date_dropped && <span className="chip ms-1 bg-waitBg text-waitInk">{t('p4c.date_dropped')}</span>}
              </li>
            ))}
            {!shown.items.length && <li className="text-mute">{t('p4c.legacy_none')}</li>}
          </ul>
        </div>
      )}
    </FormDialog>
  );
}

/** D60: the generic picker of a declared link (table register_links): any field that names a record of another register, without a hand-coded picker. */
export function RecordLinkSelect({ registerKey, field, siteId, value, onChange, editable, invalid, targetLabel, hint: typedHint }: {
  registerKey: string; field: string; siteId: string | null | undefined; value: unknown; onChange: (v: string | null) => void; editable: boolean; invalid?: boolean; targetLabel?: string; hint?: string;
}) {
  const { t } = useTranslation();
  const hint = t(`p4c.link_hint_${field}`, { defaultValue: '' });
  const q = useRegisterLinkOptions(registerKey, field, siteId, editable);
  const items = q.data ?? [];
  const cur = typeof value === 'string' ? value : '';
  const chosen = items.find((i) => i.entity_id === cur);
  // L2: while the link is empty, propose the closest records (same number, then same site); one click fills the field, nothing is saved by itself
  const sug = useRegisterLinkSuggest(registerKey, field, siteId, typedHint ?? '', editable && cur === '' && (!!siteId || !!typedHint));
  const suggestions = cur === '' ? (sug.data ?? []) : [];
  return (
    <div data-testid={`reg-link-select-${field}`}>
      {editable
        ? (
          <select id={`reg-field-${field}`} data-testid={`reg-field-${field}`} className="input" aria-invalid={invalid || undefined} value={cur} onChange={(e) => onChange(e.target.value || null)}>
            <option value="">{t('p4c.link_none', { target: targetLabel ?? '' })}</option>
            {items.map((i) => <option key={i.entity_id} value={i.entity_id}>{i.label}</option>)}
            {cur && !chosen && <option value={cur}>{cur.slice(0, 8)}</option>}
          </select>
        )
        : <div className="font-semibold" data-testid={`reg-view-${field}`}>{chosen ? chosen.label : cur ? cur.slice(0, 8) : '—'}</div>}
      {editable && suggestions.length > 0 && (
        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm" data-testid={`reg-link-suggest-${field}`}>
          <span className="text-mute">{t('p4c.link_suggested')}</span>
          {suggestions.map((s) => (
            <button key={s.entity_id} type="button" className="chip underline" data-testid={`reg-link-suggest-use-${s.entity_id}`} title={t(`p4c.link_suggest_${s.reason}`)} onClick={() => onChange(s.entity_id)}>{s.label}</button>
          ))}
        </div>
      )}
      {hint !== '' && <p className="text-sm text-mute">{hint}</p>}
    </div>
  );
}

/** 9489: the lines of a Procurement order (qty and unit cost per item). A Procurement edit holder replaces the set (reason, audited). */
export function OrderLines({ record }: { record: RegisterRecord }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language.startsWith('ar');
  const entityId = record.entity_id as string;
  const q = useOrderLines(entityId);
  const items = useWhItems({ q: '', include_inactive: false });
  const save = useSaveOrderLines();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<{ item_id: string; qty: string; unit_cost: string }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  if (q.isError) return null;
  const lines = q.data ?? [];
  const itemRows = items.data?.items ?? [];
  const nameOf = (id: string) => {
    const i = itemRows.find((x) => x.id === id);
    return i ? `${i.code} ${(ar ? i.name_ar : null) ?? i.name_en ?? ''}`.trim() : id.slice(0, 8);
  };
  const editable = !!record.allowed_actions?.includes('edit');
  const start = () => {
    setRows(lines.map((l) => ({ item_id: l.item_id, qty: String(l.qty), unit_cost: l.unit_cost == null ? '' : String(l.unit_cost) })));
    setErr(null);
    setOpen(true);
  };
  const patch = (i: number, p2: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p2 } : r)));
  const valid = rows.length > 0 && rows.every((r) => r.item_id && Number(r.qty) > 0 && (r.unit_cost === '' || Number(r.unit_cost) >= 0)) && new Set(rows.map((r) => r.item_id)).size === rows.length;
  const submit = (reason: string) => save.mutate(
    { entityId, reason, lines: rows.map((r) => ({ item_id: r.item_id, qty: Number(r.qty), ...(r.unit_cost !== '' ? { unit_cost: Number(r.unit_cost) } : {}) })) },
    { onSuccess: () => { setOpen(false); toast(t('p4c.ol_saved'), 'ok'); }, onError: (e) => setErr(errText(e, t)) },
  );
  return (
    <section aria-labelledby="rs-order-lines" data-testid="reg-section-order-lines" className="space-y-2">
      <div className="flex items-center gap-2">
        <h3 id="rs-order-lines" className="font-semibold">{t('p4c.ol_title')}</h3>
        {editable && <button type="button" className="btn" data-testid="reg-ol-edit" onClick={start}>{t('p4c.ol_edit')}</button>}
      </div>
      {lines.length === 0
        ? <p className="text-sm text-mute" data-testid="reg-ol-empty">{t('p4c.ol_none')}</p>
        : (
          <ul className="space-y-1 text-sm" data-testid="reg-ol-list">
            {lines.map((l) => (
              <li key={l.id} data-testid={`reg-ol-${l.item_id}`}>
                <span className="font-semibold">{nameOf(l.item_id)}</span>{' · '}{t('p4c.ol_qty', { qty: l.qty })}{l.unit_cost != null ? ` · ${t('p4c.ol_cost', { cost: l.unit_cost })}` : ''}
              </li>
            ))}
          </ul>
        )}
      <FormDialog open={open} onClose={() => setOpen(false)} testid="reg-ol" wide title={t('p4c.ol_title')} submitLabel={t('p4c.ol_save')} busy={save.isPending} error={err} disabled={!valid} onSubmit={submit}>
        <p className="text-sm text-mute">{t('p4c.ol_hint')}</p>
        {rows.map((r, i) => (
          <div className="grid grid-cols-1 gap-2 rounded border border-line p-2 sm:grid-cols-4" data-testid={`reg-ol-row-${i}`} key={i}>
            <select className="input sm:col-span-2" aria-label={t('wh.code')} data-testid={`reg-ol-item-${i}`} value={r.item_id} onChange={(e) => patch(i, { item_id: e.target.value })}>
              <option value="">{t('wh.rc_pick_item')}</option>
              {itemRows.map((it) => <option key={it.id} value={it.id}>{it.code} {(ar ? it.name_ar : null) ?? it.name_en ?? ''}</option>)}
            </select>
            <input className="input" type="number" min="0" step="any" aria-label={t('wh.qty')} data-testid={`reg-ol-qty-${i}`} value={r.qty} onChange={(e) => patch(i, { qty: e.target.value })} />
            <div className="flex gap-2">
              <input className="input" type="number" min="0" step="any" aria-label={t('wh.unit_cost')} placeholder={t('wh.unit_cost')} data-testid={`reg-ol-cost-${i}`} value={r.unit_cost} onChange={(e) => patch(i, { unit_cost: e.target.value })} />
              <button type="button" className="btn" aria-label={t('p4c.ol_del')} data-testid={`reg-ol-del-${i}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
            </div>
          </div>
        ))}
        <button type="button" className="btn" data-testid="reg-ol-add" onClick={() => setRows([...rows, { item_id: '', qty: '', unit_cost: '' }])}><Plus size={14} />{t('p4c.ol_add')}</button>
      </FormDialog>
    </section>
  );
}
