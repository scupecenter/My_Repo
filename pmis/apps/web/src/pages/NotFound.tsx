import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';

/** The page for an address that matches no screen (a typo, an old bookmark, a removed link). It is a real 404, not a "coming later" notice: the text is the same whether the page is missing or not open to you, so existence is never revealed, and it offers Back, Home and the command bar. Screens that really come later keep their own notice (RegisterSoon). */
export function NotFound() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const openSearch = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
  return (
    <section className="mx-auto max-w-lg space-y-3 p-6 text-start" data-testid="page-not-found" role="alert">
      <p className="text-sm font-semibold text-mute">404</p>
      <h1 className="text-xl font-bold">{t('notFound.title')}</h1>
      <p className="text-sm text-mute">{t('notFound.note')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="not-found-back" onClick={() => nav(-1)}>{t('notFound.back')}</button>
        <Link to="/" className="btn btn-accent" data-testid="not-found-home">{t('notFound.home')}</Link>
        <button type="button" className="btn" data-testid="not-found-search" onClick={openSearch}>{t('notFound.search')}</button>
      </div>
    </section>
  );
}
