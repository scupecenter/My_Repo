import { useTranslation } from 'react-i18next';
import { useImpact } from '@/api/impact';
import type { EntityKind } from '@/api/entityRelated';

/** 0.15.1100: what depends on this record, shown inside the void, cancel and merge dialogs. Read only: it changes nothing and blocks nothing. It reads the
 *  related-records readers on the server; a part the caller may not read is not sent, so it is not counted here. */
export function ImpactNotice({ kind, registerKey, id }: { kind?: EntityKind; registerKey?: string; id: string }) {
  const { t } = useTranslation();
  const q = useImpact(kind ? { kind } : { registerKey: registerKey as string }, id);
  if (q.isLoading) return <p className="text-sm text-mute" data-testid="impact-loading">{t('common.loading')}</p>;
  if (q.isError || !q.data) return <p className="text-sm text-mute" data-testid="impact-error">{t('impact.error')}</p>;
  if (!q.data.has_dependents) return <p className="text-sm text-mute" data-testid="impact-none">{t('impact.none')}</p>;
  return (
    <section className="rounded border border-line p-2 text-sm" aria-label={t('impact.title')} data-testid="impact-notice">
      <h4 className="font-semibold">{t('impact.title')}</h4>
      <p className="text-mute">{t('impact.total', { count: q.data.total })}{q.data.truncated ? ` (${t('impact.at_least')})` : ''}</p>
      <ul className="ms-3 list-disc">
        {q.data.groups.map((g) => (
          <li key={`${g.group}-${g.register_key ?? ''}-${g.direction ?? ''}`} data-testid={`impact-group-${g.group}${g.register_key ? `-${g.register_key}` : ''}${g.direction ? `-${g.direction}` : ''}`}>
            {g.group === 'register' ? t(`related.register.${g.register_key}`, { defaultValue: g.register_key ?? '' }) : t(`related.group.${g.group}`)}
            {g.direction ? ` (${t(`impact.dir_${g.direction}`)})` : ''}: {g.truncated ? `${g.count}+` : g.count}
          </li>
        ))}
      </ul>
    </section>
  );
}
