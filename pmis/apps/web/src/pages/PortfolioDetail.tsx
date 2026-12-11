import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAddPortfolioSite, useDeletePortfolio, usePortfolio, usePostPortfolioStatus, useRemovePortfolioSite, useSetPortfolioSite, useUpdatePortfolio } from '@/api/portfolios';
import { useSites, type SiteFilters } from '@/api/sites';
import type { PortfolioDetail, PortfolioSiteRow, UserPickerItem } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { PeoplePicker } from '@/components/PeoplePicker';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { fmtDate } from '@/lib/time';

const RAG_CLASS: Record<string, string> = { on_track: 'bg-openBg text-openInk', at_risk: 'bg-waitBg text-waitInk', off_track: 'bg-lateBg text-lateInk' };
const PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
const HEALTHS = ['on_track', 'at_risk', 'off_track'] as const;

function Progress({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="text-mute">—</span>;
  return (
    <span className="flex items-center gap-2">
      <span className="h-2 w-20 overflow-hidden rounded bg-card2"><span className="block h-full rounded bg-openBg" style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} /></span>
      <span className="mono">{pct.toFixed(1)}%</span>
    </span>
  );
}

/**
 * FT-02: the roll-up grid of one portfolio — one row per member site, rolled up from the Project Status engine,
 * with the portfolio totals, the latest status update, and (for a dashboard editor) the membership and status forms.
 */
export function PortfolioDetail() {
  const { t, i18n } = useTranslation();
  const { id } = useParams();
  const nav = useNavigate();
  const q = usePortfolio(id);
  const [editing, setEditing] = useState(false);
  const del = useDeletePortfolio();
  useEffect(() => { if (del.isSuccess) nav('/portfolios'); }, [del.isSuccess, nav]);
  if (q.isLoading) return <LoadingSkeleton testid="portfolio-loading" />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} testid="portfolio-error" />;
  const p: PortfolioDetail = q.data;
  return (
    <div className="space-y-4">
      <PageHeader title={p.name} subtitle={p.description ?? undefined} />
      <div className="card flex flex-wrap items-center gap-4 p-3 text-sm" data-testid="portfolio-summary">
        <span>{t('portfolios.owner')}: <strong>{p.owner.display_name}</strong> <span className="mono text-xs text-mute">({p.owner.employee_id})</span></span>
        <span>{t('portfolios.sites')}: <strong className="mono">{p.site_count}</strong></span>
        <span>{t('portfolios.progress')}: <Progress pct={p.progress_pct ?? null} /></span>
        {p.planned_pct != null && <span>{t('portfolios.planned')}: <strong className="mono">{p.planned_pct.toFixed(1)}%</strong></span>}
        {p.spi != null && <span>SPI: <strong className="mono">{p.spi.toFixed(3)}</strong></span>}
        {p.rag && <span className={`chip ${RAG_CLASS[p.rag]}`}>{t(`portfolios.health_${p.rag}`)}</span>}
        {p.latest_status && <span>{t('portfolios.latest_status')}: <span className={`chip ${RAG_CLASS[p.latest_status.health]}`}>{t(`portfolios.health_${p.latest_status.health}`)}</span> <span className="text-mute">{fmtDate(p.latest_status.week_start, i18n.language)}</span></span>}
        {p.can_edit && <span className="ms-auto flex gap-2">
          <button className="btn px-2 py-1 text-xs" data-testid="portfolio-edit" onClick={() => setEditing(true)}>{t('common.edit')}</button>
          <button className="btn px-2 py-1 text-xs" data-testid="portfolio-delete" disabled={del.isPending} onClick={() => del.mutate(p.id)}>{t('portfolios.delete')}</button>
        </span>}
      </div>
      {!p.rows.length ? <EmptyState testid="portfolio-empty" title={t('portfolios.empty_grid')} /> : (
        <table className="card w-full text-sm" data-testid="portfolio-grid">
          <thead><tr className="text-start text-mute">
            <th className="p-2 text-start font-semibold">{t('portfolios.site')}</th><th className="text-start font-semibold">{t('portfolios.status')}</th>
            <th className="text-start font-semibold">{t('portfolios.progress')}</th><th className="text-start font-semibold">{t('portfolios.planned')}</th>
            <th className="text-start font-semibold">SPI</th><th className="text-start font-semibold">{t('portfolios.priority')}</th>
            <th className="text-start font-semibold">{t('portfolios.owner')}</th><th className="text-start font-semibold">{t('portfolios.start')}</th>
            <th className="text-start font-semibold">{t('portfolios.end')}</th><th className="text-start font-semibold">{t('portfolios.open_tasks')}</th><th />
          </tr></thead>
          <tbody>
            {p.rows.map((r: PortfolioSiteRow) => (
              <tr key={r.site.id} data-testid={`portfolio-row-${r.site.id}`} className="border-t border-line">
                <td className="p-2"><Link to={`/sites/${r.site.id}`} className="font-semibold underline">{r.site.code}</Link><div className="text-xs text-mute">{r.site.name}</div></td>
                <td>{r.status}</td>
                <td><Progress pct={r.progress_pct ?? null} /></td>
                <td className="mono">{r.planned_pct == null ? '—' : `${r.planned_pct.toFixed(1)}%`}</td>
                <td className="mono">{r.spi == null ? '—' : r.spi.toFixed(3)} {r.rag && <span className={`chip ${RAG_CLASS[r.rag]}`}>{t(`portfolios.health_${r.rag}`)}</span>}</td>
                <td>{p.can_edit ? <PrioritySelect row={r} portfolioId={p.id} /> : t(`portfolios.priority_${r.priority}`)}</td>
                <td>{r.owner.display_name} <span className="mono text-xs text-mute">({r.owner.employee_id})</span></td>
                <td className="mono">{fmtDate(r.start_date, i18n.language)}</td>
                <td className="mono">{fmtDate(r.end_date, i18n.language)}</td>
                <td className="mono">{r.open_tasks}{r.overdue_tasks > 0 && <span className="chip ms-1 bg-lateBg text-lateInk">{t('portfolios.overdue', { count: r.overdue_tasks })}</span>}</td>
                <td className="p-2 text-end">{p.can_edit && <RemoveSiteButton portfolioId={p.id} siteId={r.site.id} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {p.can_edit && <AddSiteForm portfolioId={p.id} memberIds={new Set(p.rows.map((r) => r.site.id))} />}
      {p.can_edit && <StatusForm portfolioId={p.id} />}
      {p.status_updates.length > 0 && (
        <section className="card p-3" data-testid="portfolio-status-list">
          <h2 className="mb-2 font-semibold">{t('portfolios.status_updates')}</h2>
          <ul className="space-y-2">
            {p.status_updates.map((u) => (
              <li key={u.id} data-testid={`portfolio-status-${u.id}`} className="border-t border-line pt-2 text-sm">
                <span className={`chip ${RAG_CLASS[u.health]}`}>{t(`portfolios.health_${u.health}`)}</span>
                <span className="ms-2 text-mute">{fmtDate(u.week_start, i18n.language)} · {u.author.display_name}</span>
                <p className="mt-1 whitespace-pre-wrap">{u.summary}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {editing && <EditPortfolioDialog p={p} onClose={() => setEditing(false)} />}
    </div>
  );
}

function PrioritySelect({ row, portfolioId }: { row: PortfolioSiteRow; portfolioId: string }) {
  const { t } = useTranslation();
  const set = useSetPortfolioSite(portfolioId);
  return (
    <select className="input py-1 text-xs" data-testid={`portfolio-priority-${row.site.id}`} value={row.priority} disabled={set.isPending}
      aria-label={t('portfolios.priority')} onChange={(e) => set.mutate({ siteId: row.site.id, body: { priority: e.target.value as typeof PRIORITIES[number] } })}>
      {PRIORITIES.map((x) => <option key={x} value={x}>{t(`portfolios.priority_${x}`)}</option>)}
    </select>
  );
}

function RemoveSiteButton({ portfolioId, siteId }: { portfolioId: string; siteId: string }) {
  const { t } = useTranslation();
  const remove = useRemovePortfolioSite(portfolioId);
  return <button className="btn px-2 py-1 text-xs" data-testid={`portfolio-remove-${siteId}`} disabled={remove.isPending} onClick={() => remove.mutate(siteId)}>{t('common.remove')}</button>;
}

const EMPTY_FILTERS: SiteFilters = { q: '', region_id: '', scenario: '', overall_status: '', stage_code: '' };

function AddSiteForm({ portfolioId, memberIds }: { portfolioId: string; memberIds: Set<string> }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState('');
  const [priority, setPriority] = useState<typeof PRIORITIES[number]>('medium');
  const sites = useSites({ ...EMPTY_FILTERS, q }, q.trim().length >= 2);
  const add = useAddPortfolioSite(portfolioId);
  const options = (sites.data?.pages.flatMap((pg) => pg.items) ?? []).filter((s) => !memberIds.has(s.id));
  return (
    <section className="card space-y-2 p-3" data-testid="portfolio-add-site">
      <h2 className="font-semibold">{t('portfolios.add_site')}</h2>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block text-sm font-semibold">{t('portfolios.site_search')}
          <input className="input mt-1 font-normal" data-testid="portfolio-site-search" value={q} placeholder={t('portfolios.site_search_hint')} onChange={(e) => { setQ(e.target.value); setPicked(''); }} />
        </label>
        <label className="block text-sm font-semibold">{t('portfolios.site')}
          <select className="input mt-1 font-normal" data-testid="portfolio-site-pick" value={picked} disabled={!options.length} onChange={(e) => setPicked(e.target.value)}>
            <option value="">{t('portfolios.choose_site')}</option>
            {options.map((s) => <option key={s.id} value={s.id}>{s.site_code} — {s.name}</option>)}
          </select>
        </label>
        <label className="block text-sm font-semibold">{t('portfolios.priority')}
          <select className="input mt-1 font-normal" data-testid="portfolio-site-priority" value={priority} onChange={(e) => setPriority(e.target.value as typeof PRIORITIES[number])}>
            {PRIORITIES.map((x) => <option key={x} value={x}>{t(`portfolios.priority_${x}`)}</option>)}
          </select>
        </label>
        <button className="btn" data-testid="portfolio-site-add" disabled={!picked || add.isPending} onClick={() => { add.mutate({ site_id: picked, priority }); setPicked(''); setQ(''); }}>{t('portfolios.add')}</button>
      </div>
      {add.isError && <p role="alert" className="text-sm text-lateInk">{errText(add.error, t)}</p>}
    </section>
  );
}

function StatusForm({ portfolioId }: { portfolioId: string }) {
  const { t } = useTranslation();
  const [health, setHealth] = useState<typeof HEALTHS[number]>('on_track');
  const [summary, setSummary] = useState('');
  const post = usePostPortfolioStatus(portfolioId);
  return (
    <section className="card space-y-2 p-3" data-testid="portfolio-status-form">
      <h2 className="font-semibold">{t('portfolios.post_status')}</h2>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block text-sm font-semibold">{t('portfolios.health')}
          <select className="input mt-1 font-normal" data-testid="portfolio-status-health" value={health} onChange={(e) => setHealth(e.target.value as typeof HEALTHS[number])}>
            {HEALTHS.map((x) => <option key={x} value={x}>{t(`portfolios.health_${x}`)}</option>)}
          </select>
        </label>
        <label className="block grow text-sm font-semibold">{t('portfolios.summary')}
          <textarea className="input mt-1 min-h-16 w-full font-normal" data-testid="portfolio-status-summary" maxLength={4000} value={summary} onChange={(e) => setSummary(e.target.value)} />
        </label>
        <button className="btn" data-testid="portfolio-status-post" disabled={!summary.trim() || post.isPending} onClick={() => { post.mutate({ health, summary: summary.trim() }); setSummary(''); }}>{t('portfolios.post')}</button>
      </div>
      {post.isError && <p role="alert" className="text-sm text-lateInk">{errText(post.error, t)}</p>}
    </section>
  );
}

function EditPortfolioDialog({ p, onClose }: { p: PortfolioDetail; onClose: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(p.name);
  const [description, setDescription] = useState(p.description ?? '');
  const [owner, setOwner] = useState<UserPickerItem[]>([{ id: p.owner.id, display_name: p.owner.display_name, employee_id: p.owner.employee_id ?? null }]);
  const update = useUpdatePortfolio(p.id);
  useEffect(() => { if (update.isSuccess) onClose(); }, [update.isSuccess, onClose]);
  return (
    <FormDialog open testid="portfolio-edit-dialog" title={t('portfolios.edit')} submitLabel={t('common.save')} withReason={false}
      disabled={!name.trim() || owner.length !== 1} busy={update.isPending} error={update.isError ? errText(update.error, t) : null} onClose={onClose}
      onSubmit={() => update.mutate({ body: { name: name.trim(), description: description.trim() || undefined, owner_id: owner[0]!.id }, version: p.version })}>
      <label className="block text-sm font-semibold">{t('portfolios.name')}<input className="input mt-1 font-normal" data-testid="portfolio-edit-name" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="block text-sm font-semibold">{t('portfolios.description')}<textarea className="input mt-1 min-h-20 font-normal" data-testid="portfolio-edit-description" maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      <div><span className="text-sm font-semibold">{t('portfolios.owner')}</span><PeoplePicker id="portfolio-edit-owner" single value={owner} onChange={setOwner} /></div>
    </FormDialog>
  );
}
