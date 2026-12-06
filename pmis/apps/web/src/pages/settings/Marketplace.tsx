import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { useMarketplace, type MarketplaceCard } from '@/api/marketplace';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';

const KINDS = ['module', 'custom_register', 'ui_feature', 'module_switch'] as const;
const STATES = ['on', 'off'] as const;

/**
 * Settings, Screens, Marketplace (FT-32, contract 0.15.5070, spec docs/specs/ft32-app-marketplace.md): every optional part of the system as a card,
 * read live from the owning mechanisms. This slice is read only: a card names the Settings screen that owns the part, and turning anything on or off
 * stays with that screen (its reason, If-Match and audit row). A card the caller may not change is shown read only, never hidden.
 */
export function Marketplace() {
  const { t, i18n } = useTranslation();
  const q = useMarketplace();
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<string>('all');
  const [state, setState] = useState<string>('all');
  const cards = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (q.data?.cards ?? []).filter((c) =>
      (kind === 'all' || c.kind === kind)
      && (state === 'all' || c.state === state)
      && (!needle || c.name_en.toLowerCase().includes(needle) || (c.name_ar ?? '').includes(search.trim()) || (c.summary_en ?? '').toLowerCase().includes(needle) || c.key.toLowerCase().includes(needle)));
  }, [q.data, search, kind, state]);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="marketplace-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="marketplace-loading" />;
  const ar = i18n.language.startsWith('ar');
  const name = (c: MarketplaceCard): string => {
    if (c.kind === 'module') {
      const k = `nav.${c.key.slice('module:'.length)}`;
      if (i18n.exists(k)) return t(k);
    }
    return ar && c.name_ar ? c.name_ar : c.name_en;
  };
  return (
    <div className="space-y-3" data-testid="page-marketplace">
      <section className="card space-y-3 p-4">
        <div>
          <h2 className="font-bold">{t('marketplace.title')}</h2>
          <p className="text-sm text-mute">{t('marketplace.note')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input type="search" className="input w-full max-w-xs" placeholder={t('marketplace.search')} aria-label={t('marketplace.search')} value={search} onChange={(e) => setSearch(e.target.value)} data-testid="mp-search" />
          {(['all', ...KINDS] as const).map((k) => (
            <button key={k} type="button" className={`btn px-2 py-1 text-xs ${kind === k ? 'btn-accent' : ''}`} data-testid={`mp-kind-${k}`} onClick={() => setKind(k)}>{t(`marketplace.kind_${k}`)}</button>
          ))}
          {(['all', ...STATES] as const).map((s) => (
            <button key={s} type="button" className={`btn px-2 py-1 text-xs ${state === s ? 'btn-accent' : ''}`} data-testid={`mp-state-${s}`} onClick={() => setState(s)}>{t(`marketplace.state_${s}`)}</button>
          ))}
        </div>
        <p className="text-xs text-mute" data-testid="mp-counts">{t('marketplace.counts', { on: q.data.counts.on, off: q.data.counts.off, total: q.data.counts.total })}</p>
      </section>
      {cards.length === 0 ? (
        <p className="card p-4 text-sm text-mute" data-testid="mp-empty">{t('marketplace.empty')}</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {cards.map((c) => {
            const id = c.key.replace(':', '-');
            return (
              <li key={c.key} className="card space-y-1 p-4" data-testid={`mp-card-${id}`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-bold">{name(c)}</h3>
                  <span className={`chip ${c.state === 'on' ? 'bg-doneBg text-doneInk' : 'bg-card2'}`} data-testid={`mp-badge-${id}`}>{t(`marketplace.${c.state}`)}</span>
                </div>
                <p className="text-xs text-mute">{t(`marketplace.kind_${c.kind}`)}</p>
                {c.summary_en && <p className="text-sm text-mute">{c.summary_en}</p>}
                {c.gated && <p className="text-xs text-mute">{t('marketplace.gated')}</p>}
                {!c.can_edit && <p className="text-xs text-mute" data-testid={`mp-readonly-${id}`}>{t('marketplace.readonly')}</p>}
                {c.settings_link && <NavLink to={c.settings_link} className="btn px-2 py-1 text-xs" data-testid={`mp-open-${id}`}>{t('marketplace.open')}</NavLink>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
