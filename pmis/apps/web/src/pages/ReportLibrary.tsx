import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useExportsLibrary, useSetReportFavourite, useTouchReportRecent, type ReportSource } from '@/api/reportSources';
import { PageHeader } from '@/components/PageHeader';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * The report library (/reports/library; migration 9906, items #677, #837). One search over the data-source index, the
 * caller's favourites and the recent reports. A source the caller may not read is never listed, and opening a report
 * still re-checks the export grant, the regions and the field rules at run time.
 */
export function ReportLibraryPage() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [q, setQ] = useState('');
  const lib = useExportsLibrary(q.trim());
  const fav = useSetReportFavourite();
  const touch = useTouchReportRecent();
  const ar = i18n.language.startsWith('ar');
  if (!lib.data) return <div data-testid="page-report-library"><PageHeader title={t('reportLibrary.title')} subtitle={t('reportLibrary.subtitle')} /><QueryFallback queries={[lib]} testid="report-library-loading" /></div>;
  const nameOf = (s: { name_en: string; name_ar: string | null }) => (ar && s.name_ar ? s.name_ar : s.name_en);
  const favKeys = new Set(lib.data.favourites.map((f) => f.report_key));
  const toggleFav = (s: ReportSource) => {
    const isFav = favKeys.has(s.key);
    fav.mutate({ report_key: s.key, favourite: !isFav, label: nameOf(s) }, { onSuccess: () => toast(t(isFav ? 'reportLibrary.unfavourited' : 'reportLibrary.favourited')) });
  };
  const openSource = (s: ReportSource) => (s.kind === 'register' ? `/reports?source=${encodeURIComponent(s.source)}` : '/reports');
  return (
    <div data-testid="page-report-library" className="space-y-4">
      <PageHeader title={t('reportLibrary.title')} subtitle={t('reportLibrary.subtitle')} />
      <label className="block max-w-xl">
        <span className="sr-only">{t('reportLibrary.search')}</span>
        <input type="search" className="input w-full" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('reportLibrary.search')} aria-label={t('reportLibrary.search')} data-testid="report-library-search" />
      </label>
      <div className="grid gap-4 lg:grid-cols-[1fr_18rem]">
        <section className="card space-y-3 p-4" aria-label={t('reportLibrary.sources')}>
          <h2 className="font-bold">{t('reportLibrary.sources')}</h2>
          {lib.data.sources.length === 0 ? <p className="text-sm text-mute" data-testid="report-library-none">{t('reportLibrary.none')}</p> : (
            <ul className="space-y-2" data-testid="report-library-sources">
              {lib.data.sources.map((s) => (
                <li key={s.key} className="flex flex-wrap items-center gap-2 rounded border border-line p-2 text-sm" data-testid={`report-library-source-${s.key}`}>
                  <div className="min-w-0 flex-1">
                    <Link to={openSource(s)} onClick={() => touch.mutate({ report_key: s.key, label: nameOf(s) })} className="font-semibold text-link hover:underline">{nameOf(s)}</Link>
                    <span className="ms-2 text-mute">{s.kind === 'pmo' ? t('reportLibrary.pmo') : t('reportLibrary.register')}</span>
                    {s.certified && <span className="ms-2 rounded bg-okBg px-1 text-okInk" data-testid={`report-library-certified-${s.key}`}>{t('reportLibrary.certified')}</span>}
                    {s.hidden && <span className="ms-2 text-mute">({t('reportLibrary.hidden')})</span>}
                    <p className="text-mute">{s.description}</p>
                    <p className="text-xs text-mute">
                      {s.rows !== null && <span>{t('reportLibrary.rows', { count: s.rows })} · </span>}
                      {s.updated_at && <span>{new Date(s.updated_at).toLocaleDateString()} · </span>}
                      {!s.available && <span className="text-warn">{t('reportLibrary.not_available')}: {s.dependency}</span>}
                      {s.available && s.metric_keys.length > 0 && <span>{t('reportLibrary.metrics')}: {s.metric_keys.join(', ')}</span>}
                    </p>
                  </div>
                  <button type="button" className="btn px-2" aria-pressed={favKeys.has(s.key)} aria-label={t(favKeys.has(s.key) ? 'reportLibrary.unfavourite' : 'reportLibrary.favourite')}
                    onClick={() => toggleFav(s)} data-testid={`report-library-fav-${s.key}`}>{favKeys.has(s.key) ? '★' : '☆'}</button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <div className="space-y-4">
          <section className="card space-y-2 p-4" aria-label={t('reportLibrary.favourites')}>
            <h2 className="font-bold">{t('reportLibrary.favourites')}</h2>
            {lib.data.favourites.length === 0 ? <p className="text-sm text-mute" data-testid="report-library-no-favourites">{t('reportLibrary.no_favourites')}</p> : (
              <ul className="space-y-1 text-sm" data-testid="report-library-favourites">
                {lib.data.favourites.map((f) => <li key={f.report_key}><Link to="/reports" className="text-link hover:underline">{f.label}</Link></li>)}
              </ul>
            )}
          </section>
          <section className="card space-y-2 p-4" aria-label={t('reportLibrary.recent')}>
            <h2 className="font-bold">{t('reportLibrary.recent')}</h2>
            {lib.data.recent.length === 0 ? <p className="text-sm text-mute" data-testid="report-library-no-recent">{t('reportLibrary.no_recent')}</p> : (
              <ul className="space-y-1 text-sm" data-testid="report-library-recent">
                {lib.data.recent.map((r) => <li key={r.report_key}><Link to="/reports" className="text-link hover:underline">{r.label}</Link><span className="ms-2 text-xs text-mute">{r.viewed_at ? new Date(r.viewed_at).toLocaleDateString() : ''}</span></li>)}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
