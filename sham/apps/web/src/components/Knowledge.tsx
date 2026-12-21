import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useKnowledgeLessons, type Lesson } from '@/api/knowledge';
import { ErrorState, LoadingSkeleton } from '@/components/States';

function LessonCard({ l }: { l: Lesson }) {
  const { t } = useTranslation();
  return (
    <li className="card space-y-1 p-3" data-testid={`kb-lesson-${l.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Link to={l.href} className="font-bold underline">{l.title}</Link>
        {l.state !== 'approved' && <span className="chip bg-waitBg text-waitInk">{t('knowledge.not_approved')}</span>}
        {l.lesson_date && <span className="mono text-xs text-mute">{l.lesson_date}</span>}
        {l.site && <Link to={`/sites/${l.site.id}`} className="chip">{l.site.site_code}</Link>}
      </div>
      {l.lesson && <p className="text-sm" data-testid={`kb-text-${l.id}`}>{l.lesson}</p>}
      {l.recommendation && <p className="text-sm"><b>{t('knowledge.recommendation')}:</b> {l.recommendation}</p>}
      {l.what_happened && (
        <details className="text-sm"><summary className="cursor-pointer text-mute">{t('knowledge.what_happened')}</summary><p className="mt-1">{l.what_happened}</p></details>
      )}
      {(l.applied_to || l.source) && (
        <p className="text-xs text-mute">{l.applied_to && `${t('knowledge.applied_to')}: ${l.applied_to}`}{l.applied_to && l.source && ' · '}{l.source && `${t('knowledge.source')}: ${l.source}`}</p>
      )}
    </li>
  );
}

/**
 * Knowledge base (FT2-16, contract 0.15.8603): the lessons of the Lessons Learned register read as a library. Search, a chip per category with its count,
 * and the lessons newest first with the lesson, the recommendation and where it was applied. A card opens its record. Read only; the server decides what a
 * caller may see. With `siteId` it shows the lessons of that one site (the Lessons tab of the Site page).
 */
export function KnowledgeLessons({ siteId }: { siteId?: string }) {
  const { t, i18n } = useTranslation();
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const ar = i18n.language === 'ar';
  const query = useKnowledgeLessons({ q: q.trim().length >= 1 ? q.trim() : '', category, siteId });
  const first = query.data?.pages[0];
  const items = (query.data?.pages ?? []).flatMap((p) => p.items);
  return (
    <section className="space-y-3" data-testid="knowledge" aria-label={t('knowledge.title')}>
      <header className="flex flex-wrap items-end gap-3">
        <div className="me-auto">
          <h2 className="text-lg font-bold">{siteId ? t('knowledge.site_title') : t('knowledge.title')}</h2>
          <p className="text-xs text-mute">{t('knowledge.note')}</p>
        </div>
        <Link className="btn text-sm" to="/registers/lessons_learned" data-testid="kb-add">{t('knowledge.add')}</Link>
        {siteId && <Link className="btn text-sm" to="/library/knowledge">{t('knowledge.open_all')}</Link>}
      </header>
      <input className="input w-full" type="search" data-testid="kb-search" aria-label={t('knowledge.search')} placeholder={t('knowledge.search')} value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />
      {first && first.categories.length > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('knowledge.categories')} data-testid="kb-categories">
          <button type="button" aria-pressed={category === ''} className={`chip ${category === '' ? 'bg-accentSoft text-accentText' : ''}`} onClick={() => setCategory('')}>{t('knowledge.all')}</button>
          {first.categories.map((c) => (
            <button key={c.code} type="button" aria-pressed={category === c.code} data-testid={`kb-cat-${c.code}`} className={`chip ${category === c.code ? 'bg-accentSoft text-accentText' : ''}`}
              onClick={() => setCategory(category === c.code ? '' : c.code)}>{ar && c.label_ar ? c.label_ar : c.label_en} <span className="mono">{c.count}</span></button>
          ))}
        </div>
      )}
      {query.isLoading && <LoadingSkeleton rows={3} testid="kb-loading" />}
      {query.isError && <ErrorState onRetry={() => void query.refetch()} testid="kb-error" />}
      {first && <p className="text-xs text-mute" role="status" data-testid="kb-total">{t('knowledge.total', { count: first.total })}{first.only_approved ? ` · ${t('knowledge.only_approved')}` : ''}</p>}
      <ul className="space-y-2">{items.map((l) => <LessonCard key={l.id} l={l} />)}</ul>
      {first && items.length === 0 && <p className="card p-4 text-sm text-mute" data-testid="kb-empty">{t('knowledge.empty')}</p>}
      {query.hasNextPage && <button type="button" className="btn text-sm" data-testid="kb-more" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{t('knowledge.more')}</button>}
    </section>
  );
}
