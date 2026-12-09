import { useTranslation } from 'react-i18next';
import { useSiteMasterSections } from '@/api/siteMaster';
import { bareHeader } from '@/components/TableStandard';
import { FROZEN_BASE_ORDS, FROZEN_EXTRA_MAX, useFrozenExtra } from '@/lib/frozenColsPref';

/**
 * Administration > Settings > Screens > Tables, second card (AGR-FROZEN-COLS-SITEHUB): the extra frozen columns of Site Hub. # and Site ID are always
 * frozen; each person adds up to three more Master columns after them. The choice is the same in every scope and personal (kept in the person's own
 * draft store, like the Records choice): it follows them to any device, applies at once and needs no admin right, reason or audit row.
 */
export function FrozenColumnsSettings() {
  const { t } = useTranslation();
  const q = useSiteMasterSections();
  const [ords, setOrds] = useFrozenExtra();
  const cols = (q.data?.items.find((m) => m.key === 'master') ?? q.data?.items[0])?.columns ?? [];
  const pickable = cols.filter((c) => !FROZEN_BASE_ORDS.includes(c.ord)).sort((a, b) => a.ord - b.ord);
  const name = (o: number) => { const c = cols.find((x) => x.ord === o); return c ? bareHeader(c) : `#${o}`; };
  const full = ords.length >= FROZEN_EXTRA_MAX;
  const toggle = (o: number) => setOrds(ords.includes(o) ? ords.filter((x) => x !== o) : [...ords, o]);
  const move = (o: number, d: -1 | 1) => { const i = ords.indexOf(o), j = i + d; if (i < 0 || j < 0 || j >= ords.length) return; const n = [...ords]; [n[i], n[j]] = [n[j]!, n[i]!]; setOrds(n); };
  return (
    <section className="card space-y-3 p-4" data-testid="page-frozen-cols-settings">
      <div>
        <h2 className="font-bold">{t('frozencols.title')}</h2>
        <p className="text-sm text-mute">{t('frozencols.note', { max: FROZEN_EXTRA_MAX })}</p>
      </div>
      <ol className="flex flex-wrap gap-1" aria-label={t('frozencols.picked')} data-testid="frozen-cols-picked">
        {ords.map((o, i) => (
          <li key={o} className="chip flex items-center gap-1 bg-card2" data-testid={`frozen-pick-${o}`}>
            <span>{name(o)}</span>
            <button type="button" className="px-1" aria-label={t('frozencols.earlier')} disabled={i === 0} data-testid={`frozen-up-${o}`} onClick={() => move(o, -1)}>↑</button>
            <button type="button" className="px-1" aria-label={t('frozencols.later')} disabled={i === ords.length - 1} data-testid={`frozen-down-${o}`} onClick={() => move(o, 1)}>↓</button>
            <button type="button" className="px-1" aria-label={t('frozencols.remove')} data-testid={`frozen-remove-${o}`} onClick={() => toggle(o)}>×</button>
          </li>
        ))}
        {!ords.length && <li className="text-sm text-mute" data-testid="frozen-none">{t('frozencols.none')}</li>}
      </ol>
      <ul className="grid max-h-72 gap-1 overflow-auto sm:grid-cols-2" data-testid="frozen-cols-list">
        {pickable.map((c) => {
          const on = ords.includes(c.ord);
          return (
            <li key={c.ord}>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={on} disabled={!on && full} data-testid={`frozen-opt-${c.ord}`} onChange={() => toggle(c.ord)} />
                {bareHeader(c)}
              </label>
            </li>
          );
        })}
      </ul>
      {full && <p className="text-xs text-mute" data-testid="frozen-full">{t('frozencols.full', { max: FROZEN_EXTRA_MAX })}</p>}
      <button type="button" className="btn" disabled={!ords.length} data-testid="frozen-reset" onClick={() => setOrds([])}>{t('frozencols.reset')}</button>
    </section>
  );
}
