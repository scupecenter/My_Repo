import { useTranslation } from 'react-i18next';
import { rowDay, type GanttModel } from '@/lib/gantt';

/**
 * C-092: the dependency network of a site. The same stages and the same "waits for" order as the timeline, drawn as boxes joined by arrows: the chain
 * of the site from the first stage to the last. An arrow is red when the later stage is dated before the one it waits for; a stage with no date is
 * already left out of the model. Read only: a click on a stage opens it in the stages list through `onOpen`.
 */
export function SiteNetwork({ model, onOpen, critical }: { model: GanttModel; onOpen?: (code: string) => void; critical?: Set<string> }) {
  const { t, i18n } = useTranslation();
  const nm = (n: { name_en: string; name_ar?: string | null }) => (i18n.language === 'ar' && n.name_ar) || n.name_en;
  const iso = (d: number | null) => (d === null ? '' : new Date(d * 86_400_000).toISOString().slice(0, 10));
  return (
    <ol className="flex flex-wrap items-stretch gap-y-3" data-testid="site-network">
      {model.rows.map((r, i) => {
        const dep = model.deps.find((d) => d.to === r.code);
        return (
          <li key={r.code} className="flex items-center" data-testid={`net-node-${r.code}`}>
            {i > 0 && (
              <span className={`mx-1 text-lg ${dep?.conflict ? 'text-late' : 'text-mute'}`} data-testid={`net-edge-${r.code}`} data-conflict={dep?.conflict ? 'true' : 'false'}
                title={dep ? (dep.conflict ? t('gantt.dep_conflict') : t('gantt.dep_ok')) : undefined} aria-hidden="true">{i18n.language === 'ar' ? '←' : '→'}</span>
            )}
            <button type="button" onClick={() => onOpen?.(r.code)} data-critical={critical?.has(r.code) ? 'true' : 'false'} data-testid={`net-stage-${r.code}`}
              title={critical?.has(r.code) ? t('gantt.critical_stage') : undefined}
              className={`rounded border px-2 py-1 text-start text-sm ${dep?.conflict ? 'border-late' : 'border-line'} ${critical?.has(r.code) ? 'ring-2 ring-late' : ''} ${r.actual !== null ? 'bg-accent/10' : 'bg-card'}`}>
              <span className="block font-semibold">{nm(r.node)}</span>
              <span className="block text-xs text-mute" dir="ltr">{iso(rowDay(r))}{r.actual !== null ? ` · ${t('gantt.actual')}` : r.planned !== null ? ` · ${t('gantt.planned')}` : ` · ${t('gantt.baseline')}`}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
