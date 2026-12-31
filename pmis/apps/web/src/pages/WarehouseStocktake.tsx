import { useQuery } from '@tanstack/react-query';
import { ClipboardCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '@/api/client';
import { useMe } from '@/api/hooks';
import type { Page, SiteListItem, StockLevel } from '@/api/types';
import { ADJUST_REASONS, useApproveStocktake, useCreateMovement, useRecordStocktake, useStartStocktake, useStock, useStocktakes, type AdjustReason } from '@/api/warehouse';
import { useToast } from '@/components/Toast';
import { hasGrant, isAdmin } from '@/lib/perm';
import { registerErrorMessage } from '@/lib/registerErrors';
import { Select } from '@/components/ui/Select';

const rowKey = (s: StockLevel) => `${s.item_id}:${s.site_id ?? ''}`;

/**
 * Warehouse > Stocktake (GAP2-12): the physical count. The counter types what is actually on the shelf next to the book quantity; every row whose
 * count differs becomes one signed line (surplus positive, shortage negative) of a single ADJ document with a reason, raised through the existing
 * movement door (POST /warehouse/movements, record_type adj) and approved like any other warehouse document. Nothing is written before that:
 * the count itself lives on the screen only. One count covers one scope (the central warehouse or one site), because an ADJ belongs to one scope.
 * No new table, no contract change, no permission change: the warehouse view reads the stock and the same rights as a manual ADJ post it.
 */
export function Stocktake() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const canPost = isAdmin(me) || hasGrant(me, 'create');
  const [q, setQ] = useState('');
  const list = useStock(q);
  const rows = useMemo(() => list.data?.items ?? [], [list.data]);
  const siteIds = useMemo(() => [...new Set(rows.map((s) => s.site_id).filter((x): x is string => !!x))], [rows]);
  const siteNames = useQuery({
    queryKey: ['wh-st-sites', siteIds.join(',')], enabled: siteIds.length > 0,
    queryFn: async () => {
      const r = await api.get<Page<SiteListItem>>('/sites', { query: { limit: 200 } });
      return new Map(r.items.map((x) => [x.id, x.site_code]));
    }, staleTime: 300_000,
  });
  const [scope, setScope] = useState<string>(''); // '' = central warehouse
  const scoped = useMemo(() => rows.filter((s) => (s.site_id ?? '') === scope), [rows, scope]);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<AdjustReason>('count difference');
  const [remark, setRemark] = useState('');
  const [blind, setBlind] = useState(false);
  const [tolerance, setTolerance] = useState('0');
  const sessions = useStocktakes();
  const startSession = useStartStocktake();
  const recordSession = useRecordStocktake();
  const approveSession = useApproveStocktake();
  const [err, setErr] = useState<string | null>(null);
  const create = useCreateMovement();
  const counted = scoped.filter((s) => (counts[rowKey(s)] ?? '').trim() !== '');
  const variances = counted.filter((s) => Number(counts[rowKey(s)]) !== s.on_hand);
  const invalid = counted.some((s) => { const n = Number(counts[rowKey(s)]); return !Number.isFinite(n) || n < 0; });
  const ready = canPost && variances.length > 0 && !invalid && !!reason;

  async function post() {
    setErr(null);
    try {
      const m = await create.mutateAsync({
        record_type: 'adj', ...(scope ? { site_id: scope } : {}), adjust_reason: reason,
        ...(remark.trim() ? { remark: remark.trim() } : {}),
        lines: variances.map((s) => ({ item_id: s.item_id, qty: Number(counts[rowKey(s)]) - s.on_hand })),
      });
      toast(t('wh.st_sent', { doc: m.doc_no ?? '' }));
      setCounts({}); setRemark('');
    } catch (e) {
      setErr(e instanceof ApiError ? registerErrorMessage(t, e) : t('wh.st_failed'));
    }
  }

  return (
    <div className="space-y-3" data-testid="wh-stocktake">
      <p className="text-sm text-mute">{t('wh.st_note')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input w-64" data-testid="wh-st-search" placeholder={t('wh.st_search')} value={q} onChange={(e) => setQ(e.target.value)} />
        {siteIds.length > 0 && (
          <Select className="input" aria-label={t('wh.st_scope')} data-testid="wh-st-scope" value={scope} onChange={(e) => { setScope(e.target.value); setCounts({}); }}>
            <option value="">{t('wh.st_central')}</option>
            {siteIds.map((id) => <option key={id} value={id}>{siteNames.data?.get(id) ?? id.slice(0, 8)}</option>)}
          </Select>
        )}
        <span className="chip bg-card text-ink" data-testid="wh-st-progress">{t('wh.st_progress', { counted: counted.length, total: scoped.length })}</span>
      </div>
      {list.isError && <p role="alert" className="text-lateInk">{t('wh.st_failed')}</p>}
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-sm" data-testid="wh-st-table">
          <caption className="sr-only">{t('wh.title')}</caption>
          <thead className="border-b border-line text-start text-mute">
            <tr><th className="p-2 text-start">{t('wh.code')}</th><th className="p-2 text-start">{t('wh.uom')}</th><th className="p-2 text-end">{t('wh.on_hand')}</th><th className="p-2 text-end">{t('wh.st_counted')}</th><th className="p-2 text-end">{t('wh.st_variance')}</th></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {scoped.map((s) => {
              const raw = counts[rowKey(s)] ?? '';
              const n = raw.trim() === '' ? null : Number(raw);
              const diff = n === null || !Number.isFinite(n) ? null : n - s.on_hand;
              const bad = n !== null && (!Number.isFinite(n) || n < 0);
              return (
                <tr key={rowKey(s)} data-testid={`wh-st-row-${s.item_code}`}>
                  <td className="p-2"><b className="mono">{s.item_code}</b> {s.item_name}</td>
                  <td className="p-2">{s.uom ?? ''}</td>
                  <td className="p-2 text-end" data-testid={`wh-st-book-${s.item_code}`}>{s.on_hand.toLocaleString(i18n.language)}</td>
                  <td className="p-2 text-end">
                    <input
                      className={`input w-24 text-end ${bad ? 'border-lateInk' : ''}`} inputMode="decimal" data-testid={`wh-st-count-${s.item_code}`}
                      value={raw} aria-label={`${t('wh.st_counted')} ${s.item_code}`}
                      onChange={(e) => setCounts((c) => ({ ...c, [rowKey(s)]: e.target.value }))}
                    />
                  </td>
                  <td className="p-2 text-end" data-testid={`wh-st-var-${s.item_code}`}>
                    {diff !== null && diff !== 0 && <span className={`chip ${diff < 0 ? 'bg-lateBg text-lateInk' : 'bg-card text-ok'}`}>{diff > 0 ? '+' : ''}{diff.toLocaleString(i18n.language)}</span>}
                    {diff === 0 && <span className="text-mute">0</span>}
                    {bad && <span className="text-lateInk">{t('wh.st_invalid')}</span>}
                  </td>
                </tr>
              );
            })}
            {!list.isLoading && scoped.length === 0 && <tr><td colSpan={5} className="p-4 text-center text-mute">{t('wh.empty')}</td></tr>}
          </tbody>
        </table>
      </div>
      {canPost && (
        <div className="card flex flex-wrap items-center gap-2 p-3" data-testid="wh-st-submit-bar">
          <ClipboardCheck size={16} aria-hidden />
          <span className="text-sm" data-testid="wh-st-summary">{t('wh.st_summary', { count: variances.length })}</span>
          <Select className="input" aria-label={t('wh.adjust_reason')} data-testid="wh-st-reason" value={reason}
            onChange={(e) => setReason(e.target.value as AdjustReason)}>
            {ADJUST_REASONS.map((r) => <option key={r} value={r}>{t(`wh.adjust_reason_${r.replace(/ /g, '_')}`)}</option>)}
          </Select>
          <input className="input min-w-56 flex-1" data-testid="wh-st-remark" placeholder={t('wh.st_remark')} value={remark} onChange={(e) => setRemark(e.target.value)} />
          <button type="button" className="btn btn-primary" data-testid="wh-st-post" disabled={!ready || create.isPending} onClick={() => void post()}>{t('wh.st_post')}</button>
        </div>
      )}
      {canPost && (
        <div className="card space-y-2 p-3" data-testid="wh-st-session">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1 text-sm">
              <input type="checkbox" data-testid="wh-st-blind" checked={blind} onChange={(e) => setBlind(e.target.checked)} />
              {t('wh.st_blind')}</label>
            <label className="text-sm">{t('wh.st_tolerance')}
              <input className="input ms-1 w-24" inputMode="decimal" data-testid="wh-st-tolerance" value={tolerance}
                onChange={(e) => setTolerance(e.target.value)} /></label>
            <button type="button" className="btn" data-testid="wh-st-start" disabled={startSession.isPending}
              onClick={() => startSession.mutate({ ...(scope ? { site_id: scope } : {}), blind,
                tolerance: Math.max(0, Number(tolerance) || 0), adjust_reason: reason,
                remark: remark.trim() || undefined, reason: remark.trim().length >= 3 ? remark.trim() : 'stocktake session' })}>
              {t('wh.st_start')}</button>
          </div>
          {(sessions.data?.items ?? []).map((s) => (
            <div key={s.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`wh-st-session-${s.id}`}>
              <span className="chip bg-card text-ink">{t(`wh.st_state_${s.state}`)}</span>
              <span>{s.lines.length} {t('wh.st_lines')}</span>
              {s.lines.some((l) => l.needs_recount) && <span className="text-lateInk">{t('wh.st_recount')}</span>}
              {(s.state === 'counting' || s.state === 'recount_required' || s.state === 'counted') && (
                <button type="button" className="btn" data-testid={`wh-st-record-${s.id}`}
                  disabled={recordSession.isPending || counted.length === 0}
                  onClick={() => recordSession.mutate({ id: s.id,
                    lines: counted.map((x) => ({ item_id: x.item_id, counted_qty: Number(counts[rowKey(x)]) })) })}>
                  {t('wh.st_record')}</button>)}
              {s.state === 'counted' && (
                <button type="button" className="btn btn-primary" data-testid={`wh-st-approve-${s.id}`}
                  disabled={approveSession.isPending}
                  onClick={() => approveSession.mutate({ id: s.id,
                    reason: remark.trim().length >= 3 ? remark.trim() : 'stocktake approval' })}>
                  {t('wh.st_approve')}</button>)}
            </div>))}
        </div>
      )}
      {err && <p role="alert" className="text-lateInk" data-testid="wh-st-error">{err}</p>}
    </div>
  );
}
