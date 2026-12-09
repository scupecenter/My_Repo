import { useTranslation } from 'react-i18next';
import type { RollupShown } from '@/api/rollups';

type Shown = RollupShown & { rollup?: boolean; name_en?: string; name_ar?: string | null };

/** LH-7: the stored roll-up values of a record (what the linked records add up to), each with the time it was computed. A value the caller may not see is marked, never shown. */
export function RollupValues({ derived }: { derived?: Record<string, unknown> | null }) {
  const { t, i18n } = useTranslation();
  const items = Object.entries(derived ?? {}).filter((e): e is [string, Shown] => !!e[1] && typeof e[1] === 'object' && (e[1] as Shown).rollup === true);
  if (!items.length) return null;
  return (
    <section aria-labelledby="rs-rollups" data-testid="reg-section-rollups" className="space-y-2">
      <h3 id="rs-rollups" className="font-semibold">{t('registers.rollups')}</h3>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        {items.map(([code, x]) => (
          <div key={code} className="contents" data-testid={`rollup-${code}`}>
            <dt className="text-mute">{(i18n.language === 'ar' && x.name_ar) || x.name_en || code}</dt>
            <dd className="font-semibold">
              {x.withheld ? <span className="text-mute">{t('registers.rollup_withheld')}</span> : <>{x.value === null || x.value === undefined ? '—' : String(x.value)}
                {x.computed_at && <span className="ms-2 text-xs font-normal text-mute">{t('registers.rollup_as_of', { at: new Date(x.computed_at).toLocaleString(i18n.language) })}</span>}</>}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
