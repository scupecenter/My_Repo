import { useTranslation } from 'react-i18next';

/** The screens that draw phone cards (DS-3) and the column ids their cards use by default (Register screens are `register-<key>`, added by the admin by key). */
export const CARD_SCREENS: { key: string; lines: string[] }[] = [
  { key: 'sites', lines: [] }, { key: 'sites-stream', lines: [] }, { key: 'sites-menu', lines: [] },
  { key: 'my-work', lines: ['site', 'ball'] }, { key: 'daily-plan', lines: ['planned_work', 'actual_work'] },
];

type Cards = { off?: string[]; lines?: Record<string, string[]> };

/**
 * Settings > Screens > Interface: per screen, whether a phone shows cards (off keeps the full table) and which two column ids are the key lines of
 * a card. Empty lines means the screen's own defaults. Presentation only.
 */
export function CardModesEditor({ value, onChange, disabled }: { value: Cards; onChange: (next: Cards) => void; disabled?: boolean }) {
  const { t } = useTranslation();
  const off = value.off ?? [];
  const lines = value.lines ?? {};
  const setOff = (key: string, on: boolean) => onChange({ ...value, off: on ? [...off.filter((k) => k !== key), key] : off.filter((k) => k !== key) });
  const setLine = (key: string, idx: number, text: string) => {
    const cur = [...(lines[key] ?? [])];
    cur[idx] = text.trim();
    const next = cur.filter((x) => x).slice(0, 2);
    const out = { ...lines };
    if (next.length) out[key] = next; else delete out[key];
    onChange({ ...value, lines: out });
  };
  return (
    <fieldset className="border-0 p-0" disabled={disabled} data-testid="ui-cards">
      <legend className="text-sm font-semibold">{t('ui.cards')}</legend>
      <p className="text-xs text-mute">{t('ui.cards_hint')}</p>
      <div className="mt-1 space-y-1">
        {CARD_SCREENS.map((s) => (
          <div key={s.key} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`ui-cards-${s.key}`}>
            <span className="w-32 font-medium">{s.key}</span>
            <label className="flex items-center gap-1">
              <input type="checkbox" data-testid={`ui-cards-off-${s.key}`} checked={off.includes(s.key)} onChange={(e) => setOff(s.key, e.target.checked)} />
              {t('ui.cards_off')}
            </label>
            {[0, 1].map((i) => (
              <input key={i} className="input w-32 font-normal" aria-label={t('ui.cards_line', { n: i + 1 })} placeholder={s.lines[i] ?? t('ui.cards_line', { n: i + 1 })} data-testid={`ui-cards-line-${s.key}-${i}`}
                defaultValue={lines[s.key]?.[i] ?? ''} onBlur={(e) => setLine(s.key, i, e.target.value)} />
            ))}
          </div>
        ))}
      </div>
    </fieldset>
  );
}
