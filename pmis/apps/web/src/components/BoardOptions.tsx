import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { loadPref, savePref } from '@/lib/localPref';

/**
 * Uniformity (items 3, 7, 8 and the Unified Layout): the two board choices every board offers in its screen's Layout panel, kept per screen
 * on this device like the Display options. "Card fields" says which lines a card draws (the title line always stays); "Lanes" splits every
 * column into lanes by one value. Presentation only: the cards, the columns and what a person may open or move do not change.
 */
export type BoardField = { id: string; label: string };
export type BoardLaneOption = { id: string; label: string };

/** The card fields of a board: `null` in the store means "the screen's default" (every field, or `defaults` when the screen names them). */
export function useBoardFields(screen: string, fields: BoardField[], defaults?: string[], testid = `${screen}-card-fields`) {
  const { t } = useTranslation();
  const key = `board-fields:${screen}`;
  const [chosen, setChosen] = useState<string[] | null>(() => { const v = loadPref<unknown>(key, null); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null; });
  const ids = useMemo(() => fields.map((f) => f.id), [fields]);
  const on = useMemo(() => new Set((chosen ?? defaults ?? ids).filter((x) => ids.includes(x))), [chosen, defaults, ids]);
  const save = (n: string[] | null) => { setChosen(n); savePref(key, n); };
  const toggle = (id: string) => save(ids.filter((x) => (x === id ? !on.has(id) : on.has(x))));
  const menu: ReactNode = fields.length === 0 ? null : (
    <fieldset className="space-y-1 text-sm" data-testid={testid}>
      <legend className="text-mute">{t('boardopt.fields')}</legend>
      {fields.map((f) => (
        <label key={f.id} className="flex items-center gap-2"><input type="checkbox" data-testid={`${testid}-${f.id}`} checked={on.has(f.id)} onChange={() => toggle(f.id)} />{f.label}</label>
      ))}
      {chosen && <button type="button" className="text-xs text-link" data-testid={`${testid}-reset`} onClick={() => save(null)}>{t('boardopt.fields_reset')}</button>}
    </fieldset>
  );
  return { on, has: (id: string) => on.has(id), toggle, menu };
}

/** The lanes of a board: one value of the loaded cards, or none. */
export function useBoardLane(screen: string, options: BoardLaneOption[], testid = `${screen}-lane`) {
  const { t } = useTranslation();
  const key = `board-lane:${screen}`;
  const [raw, setRaw] = useState<string>(() => loadPref<string>(key, ''));
  const lane = options.some((o) => o.id === raw) ? raw : '';
  const pick = (v: string) => { setRaw(v); savePref(key, v); };
  const menu: ReactNode = options.length === 0 ? null : (
    <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t('board.swimlane')}</span>
      <select className="input w-auto py-1" data-testid={testid} value={lane} onChange={(e) => pick(e.target.value)}>
        <option value="">{t('board.lane_none')}</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </label>
  );
  return { lane, setLane: pick, menu };
}

/** Splits cards into lanes by `of` (first appearance order; an empty value is its own lane named by `blank`). */
export function intoLanes<T>(cards: T[], of: ((c: T) => string) | null): { name: string; cards: T[] }[] {
  if (!of) return [{ name: '', cards }];
  const m = new Map<string, T[]>();
  for (const c of cards) { const k = of(c).trim(); m.set(k, [...(m.get(k) ?? []), c]); }
  return [...m.entries()].map(([name, cs]) => ({ name, cards: cs }));
}
