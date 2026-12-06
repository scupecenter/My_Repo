import { ArrowDown, ArrowUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSiteMasterSections } from '@/api/siteMaster';
import { SITE_MASTER_SUBMENUS } from '@/lib/siteMasterMenus';

type Hub = { pinned?: number; scopes?: string[]; default_scopes?: string[]; hidden_cols?: number[] };

/**
 * Settings > Screens > Interface: the Site Hub. How many columns are pinned (0 to 6), the order of the scope filter, which scopes are on when nobody chose
 * (none ticked = every column) and which Master columns the Hub never shows. Presentation only: it never changes what a person may see.
 */
export function SiteHubEditor({ value, onChange, disabled }: { value: Hub; onChange: (next: Hub) => void; disabled?: boolean }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const sections = useSiteMasterSections();
  const keys = SITE_MASTER_SUBMENUS.map((m) => m.key);
  const first = (value.scopes ?? []).filter((k) => keys.includes(k));
  const order = [...first, ...keys.filter((k) => !first.includes(k))];
  const dflt = value.default_scopes ?? [];
  const hidden = value.hidden_cols ?? [];
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= order.length) return;
    const n = [...order];
    [n[i], n[j]] = [n[j]!, n[i]!];
    onChange({ ...value, scopes: n });
  };
  const master = sections.data?.items.find((m) => m.key === 'master');
  return (
    <fieldset className="space-y-2 border-0 p-0" disabled={disabled} data-testid="ui-site-hub">
      <legend className="text-sm font-semibold">{t('ui.site_hub')}</legend>
      <p className="text-xs text-mute">{t('ui.site_hub_hint')}</p>
      <label className="block text-sm">{t('ui.site_hub_pinned')}
        <input type="number" min={0} max={6} className="input ms-2 w-20 font-normal" data-testid="ui-site-hub-pinned" value={value.pinned ?? 2}
          onChange={(e) => onChange({ ...value, pinned: Math.max(0, Math.min(6, Math.trunc(Number(e.target.value) || 0))) })} />
      </label>
      <ul className="space-y-1" data-testid="ui-site-hub-scopes">
        {order.map((k, i) => {
          const m = SITE_MASTER_SUBMENUS.find((x) => x.key === k);
          return (
            <li key={k} className="flex items-center gap-2 text-sm" data-testid={`ui-site-hub-scope-${k}`}>
              <button type="button" className="btn px-1.5 py-1" aria-label={t('ui.site_hub_up')} data-testid={`ui-site-hub-up-${k}`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></button>
              <button type="button" className="btn px-1.5 py-1" aria-label={t('ui.site_hub_down')} data-testid={`ui-site-hub-down-${k}`} disabled={i === order.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></button>
              <label className="flex items-center gap-1">
                <input type="checkbox" data-testid={`ui-site-hub-default-${k}`} checked={dflt.includes(k)} onChange={(e) => onChange({ ...value, scopes: order, default_scopes: e.target.checked ? [...dflt, k] : dflt.filter((x) => x !== k) })} />
                {ar ? m?.ar : m?.en}
              </label>
            </li>
          );
        })}
      </ul>
      <details className="rounded border border-line px-2 py-1 text-sm">
        <summary className="cursor-pointer">{t('ui.site_hub_hidden', { n: hidden.length })}</summary>
        <div className="mt-1 flex max-h-56 flex-wrap gap-x-4 gap-y-1 overflow-auto">
          {(master?.columns ?? []).map((c) => (
            <label key={c.ord} className="flex items-center gap-1 text-xs">
              <input type="checkbox" data-testid={`ui-site-hub-hide-${c.ord}`} checked={hidden.includes(c.ord)}
                onChange={(e) => onChange({ ...value, hidden_cols: e.target.checked ? [...hidden, c.ord].sort((a, b) => a - b) : hidden.filter((x) => x !== c.ord) })} />
              {(ar && c.name_ar) || c.header}
            </label>
          ))}
        </div>
      </details>
    </fieldset>
  );
}
