import { useTranslation } from 'react-i18next';
import { useRegisterDefs } from '@/api/registers';
import { fieldLabel } from '@/components/RegisterFields';
import { cardFieldChoices, MAX_CARD_FIELDS } from '@/components/RegisterViews';

/**
 * Settings > Screens > Interface: the default fields on the cards of each register board (ui.features, section board_cards). One row per register,
 * up to 4 of the fields the register lists. A register with none ticked shows no field on its cards (as before); a person's own Card fields choice wins.
 */
export function BoardCardsEditor({ value, onChange, disabled }: { value: Record<string, string[]>; onChange: (next: Record<string, string[]>) => void; disabled?: boolean }) {
  const { t, i18n } = useTranslation();
  const defs = useRegisterDefs();
  const rows = (defs.data ?? []).filter((d) => cardFieldChoices(d).length > 0);
  const toggle = (key: string, code: string) => {
    const cur = value[key] ?? [];
    const next = cur.includes(code) ? cur.filter((c) => c !== code) : [...cur, code].slice(0, MAX_CARD_FIELDS);
    const out = { ...value };
    if (next.length) out[key] = next; else delete out[key];
    onChange(out);
  };
  return (
    <fieldset className="border-0 p-0" disabled={disabled} data-testid="ui-board-cards">
      <legend className="text-sm font-semibold">{t('ui.board_cards')}</legend>
      <p className="text-xs text-mute">{t('ui.board_cards_hint', { max: MAX_CARD_FIELDS })}</p>
      <div className="mt-1 space-y-1">
        {rows.map((d) => {
          const sel = value[d.register_key] ?? [];
          return (
            <details key={d.register_key} className="rounded border border-line px-2 py-1 text-sm" data-testid={`ui-board-cards-${d.register_key}`}>
              <summary className="cursor-pointer">{(i18n.language === 'ar' && d.name_ar) || d.name_en}{sel.length ? ` (${sel.length})` : ''}</summary>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                {cardFieldChoices(d).map((f) => (
                  <label key={f.code} className="flex items-center gap-1">
                    <input type="checkbox" data-testid={`ui-board-card-${d.register_key}-${f.code}`} checked={sel.includes(f.code)} disabled={!sel.includes(f.code) && sel.length >= MAX_CARD_FIELDS} onChange={() => toggle(d.register_key, f.code)} />
                    {fieldLabel(f, i18n.language)}
                  </label>
                ))}
              </div>
            </details>
          );
        })}
      </div>
    </fieldset>
  );
}
