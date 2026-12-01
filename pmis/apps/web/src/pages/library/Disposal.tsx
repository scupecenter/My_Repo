import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { useDisposal, type DisposalRow } from '@/api/library';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, QueryFallback } from '@/components/States';
import { SearchBox, ShownFooter } from '@/components/TableStandard';
import { LibraryTabs } from './LibraryTabs';

/** WH-18 (contract 0.15.1515): the read-only due-for-disposal list. The approved documents past the retention of their
 * document type (Settings > Documents > Retention). They are hidden from the Archive and never deleted. */
export function LibraryDisposal() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const [sp, setSp] = useSearchParams();
  const q = sp.get('q') ?? '';
  const rows = useDisposal({ q });
  const items = rows.data?.pages.flatMap((p) => p.items) ?? [];
  const total = rows.data?.pages[0]?.counts.total;
  const nameOf = (r: DisposalRow) => (ar && r.doc_name_ar) || r.doc_name_en;
  return (
    <div data-testid="page-library-disposal">
      <PageHeader title={t('disp.title')} subtitle={t('disp.note')} />
      <LibraryTabs />
      <div className="mb-2 max-w-sm">
        <SearchBox testid="disp-search" value={q} onChange={(v) => setSp((p) => { const n = new URLSearchParams(p); if (v) n.set('q', v); else n.delete('q'); return n; }, { replace: true })} placeholder={t('disp.search')} />
      </div>
      {!rows.data ? <QueryFallback queries={[rows]} testid="disp-loading" /> : !items.length ? <EmptyState testid="disp-none" title={t('disp.none')} /> : (
        <div className="card overflow-auto p-2">
          <table className="w-full text-sm" data-testid="disp-table">
            <thead><tr className="text-mute">
              <th className="p-1 text-start">{t('disp.col_site')}</th><th className="p-1 text-start">{t('disp.col_region')}</th><th className="p-1 text-start">{t('disp.col_document')}</th>
              <th className="p-1 text-start">{t('disp.col_file')}</th><th className="p-1 text-start">{t('disp.col_approved')}</th><th className="p-1 text-start">{t('disp.col_years')}</th>
              <th className="p-1 text-start">{t('disp.col_due')}</th><th className="p-1 text-start">{t('disp.col_overdue')}</th><th className="p-1" />
            </tr></thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.key} className="border-t border-line" data-testid={`disp-row-${r.key}`}>
                  <td className="p-1"><Link to={`/sites/${r.site_id}?tab=documents`} className="mono font-semibold" data-testid={`disp-site-${r.key}`}>{r.site_code}</Link></td>
                  <td className="p-1">{(ar && r.region_name_ar) || r.region_name}</td>
                  <td className="p-1"><span className="mono">{r.doc_code}</span> {nameOf(r)}{r.doc_number ? <span className="text-mute"> · {r.doc_number}</span> : null}</td>
                  <td className="p-1">{r.file_name ?? '—'}{r.file_count > 1 ? <span className="text-mute"> (+{r.file_count - 1})</span> : null}</td>
                  <td className="p-1">{r.approved_at}</td>
                  <td className="p-1">{t('disp.years', { n: r.years })}</td>
                  <td className="p-1">{r.due_since}</td>
                  <td className="p-1"><span className="chip bg-lateBg text-lateInk" data-testid={`disp-overdue-${r.key}`}>{t('disp.overdue_days', { n: r.days_overdue })}</span></td>
                  <td className="p-1"><Link className="btn px-1.5 py-0.5 text-xs" data-testid={`disp-open-${r.key}`} to={`/library/archive/${r.doc_code}?due=true`}>{t('disp.open_archive')}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ShownFooter testid="disp-shown" shown={items.length} filtered={total}>
        {rows.hasNextPage && <button type="button" className="btn" data-testid="disp-more" disabled={rows.isFetchingNextPage} onClick={() => void rows.fetchNextPage()}>{t('logs.load_more')}</button>}
      </ShownFooter>
    </div>
  );
}
