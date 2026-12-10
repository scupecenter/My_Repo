import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useTaskDelay } from '@/api/p4c';

/** L-A6: "What is affected if this is late": the later tasks of the site (task predecessors) and the records and snags named on the task. Read when opened. */
export function TaskDelay({ taskId }: { taskId: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const q = useTaskDelay(taskId, open);
  const d = q.data;
  const rel = (d?.related ?? []).reduce((n, g) => n + g.count, 0);
  return (
    <section aria-label={t('delay.title')} data-testid="task-delay" className="my-3 space-y-2 text-sm">
      <button type="button" className="btn" data-testid="task-delay-open" aria-expanded={open} onClick={() => setOpen(!open)}>{t('delay.title')}</button>
      {open && q.isLoading && <p className="text-mute">{t('common.loading')}</p>}
      {open && q.isError && <p role="alert" className="text-mute">{t('delay.error')}</p>}
      {open && d && d.later_tasks.length === 0 && rel === 0 && <p className="text-mute" data-testid="task-delay-empty">{t('delay.empty')}</p>}
      {open && d && d.later_tasks.length > 0 && (
        <div data-testid="task-delay-later"><div className="text-mute">{t('delay.later', { count: d.later_tasks.length })}</div>
          <ul className="ms-3 space-y-1">{d.later_tasks.map((x) => (
            <li key={x.id} className="flex flex-wrap gap-x-3"><Link className="mono underline" to={x.href}>{x.code}</Link><span>{x.name}</span>
              <span className="text-mute">{t(`regState.${x.state}`, { defaultValue: x.state })}</span><span className="text-mute">{t('delay.step', { n: x.depth })}</span></li>
          ))}</ul></div>
      )}
      {open && d && rel > 0 && (
        <div data-testid="task-delay-related"><div className="text-mute">{t('delay.related', { count: rel })}</div>
          <ul className="ms-3 space-y-1">{d.related.flatMap((g) => g.items.map((i) => (
            <li key={`${g.group}-${i.id}`}>{i.href ? <Link className="mono underline" to={i.href}>{i.title}</Link> : <span className="mono">{i.title}</span>} <span className="text-mute">{t(`related.group.${g.group}`, { defaultValue: g.register_key ?? g.group })}</span></li>
          )))}</ul></div>
      )}
    </section>
  );
}
