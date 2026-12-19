import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useStartChecklist } from '@/api/settings';
import { QueryFallback } from '@/components/States';

/**
 * Settings, Data, Project start checklist (contract 0.15.660): the standard set-up of a new project, computed from live state. Read only; each step
 * links to the Settings screen that owns it, so every change keeps that screen's own rights and audit.
 */
export function StartChecklist() {
  const { t } = useTranslation();
  const q = useStartChecklist();
  if (!q.data) return <section className="card p-4" data-testid="page-start-checklist"><QueryFallback queries={[q]} testid="sc-loading" /></section>;
  const { items, done, total } = q.data;
  return (
    <section className="card space-y-3 p-4" data-testid="page-start-checklist">
      <h2 className="font-bold">{t('settings.startChecklist_title')}</h2>
      <p className="text-sm text-mute">{t('settings.startChecklist_note')}</p>
      <p className="text-sm font-semibold" data-testid="sc-progress">{t('settings.startChecklist_progress', { done, total })}</p>
      <div className="h-2 overflow-hidden rounded bg-line" aria-hidden="true"><div className="h-2 bg-brand" style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} /></div>
      {items.length === 0 && <p className="text-sm text-mute" data-testid="sc-empty">{t('settings.startChecklist_none')}</p>}
      <ul className="space-y-2">
        {items.map((i) => (
          <li key={i.key} className="flex flex-wrap items-center gap-2" data-testid={`sc-item-${i.key}`}>
            <span className="chip" data-testid={`sc-state-${i.key}`}>{t(i.done ? 'settings.startChecklist_done' : 'settings.startChecklist_todo')}</span>
            <span className="min-w-0 flex-1 text-sm">{t(`settings.startChecklist_step_${i.key}`)}</span>
            <span className="text-xs text-mute">{t('settings.startChecklist_count', { count: i.count })}</span>
            <Link className="btn px-2 py-0.5 text-xs" to={i.link} data-testid={`sc-open-${i.key}`}>{t('settings.startChecklist_open')}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
