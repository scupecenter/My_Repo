import { cleanRules, type FormatRule } from './condFormat';
import { loadPref, savePref } from './localPref';

/** A column of a list screen. `forbidden` = hidden by permission: never shown, never offered, never stored as visible (plan G1/G11). */
export type ColDef = { id: string; w: number; min?: number; max?: number; pinned?: boolean; forbidden?: boolean; off?: boolean };
export type Density = 'comfortable' | 'normal' | 'compact';
export const DENSITIES: Density[] = ['compact', 'normal', 'comfortable'];
export const isDensity = (d: unknown): d is Density => d === 'comfortable' || d === 'normal' || d === 'compact';
/** W8 item 4: the Display menu of a site-data table (the density is the column prefs' own). */
/** Decision V6 (0.15.574): the card size of the board views, a personal Display option per screen. */
export type CardSize = 'sm' | 'md' | 'lg';
export const CARD_SIZES: readonly CardSize[] = ['sm', 'md', 'lg'];
export type DisplayOpts = { size: 'sm' | 'md' | 'lg'; align: 'start' | 'center'; wrap: boolean; zebra: boolean; /** Item 9: the count and the status distribution bar on the header of every group of a grouped table */ groupbar: boolean; /** Decision V8 (0.15.573): the list-value colours of item 15 (#321) in this screen's cells; on by default */ colors: boolean; /** N-054: range copy, paste and fill-down on the Site Master grid */ rangeedit: boolean; /** V6: card size of the board (compact/comfortable/large), shown in the Layout panel while the board is on */ card: CardSize };
export type Display = DisplayOpts & { density: Density };
/** The look before W8, used until Settings > Display answers (and when it cannot be read). */
export const DISPLAY_SEED: Display = { size: 'md', align: 'start', density: 'comfortable', wrap: false, zebra: true, groupbar: true, rangeedit: true, colors: true, card: 'md' };
/** Only the known Display keys with a valid value (a stored or saved value from an older build is dropped, never trusted). */
export function cleanDisplay(d: unknown): Partial<DisplayOpts> | undefined {
  if (!d || typeof d !== 'object') return undefined;
  const x = d as Record<string, unknown>, out: Partial<DisplayOpts> = {};
  if (x.size === 'sm' || x.size === 'md' || x.size === 'lg') out.size = x.size;
  if (x.align === 'start' || x.align === 'center') out.align = x.align;
  if (typeof x.wrap === 'boolean') out.wrap = x.wrap;
  if (typeof x.zebra === 'boolean') out.zebra = x.zebra;
  if (typeof x.groupbar === 'boolean') out.groupbar = x.groupbar;
  if (typeof x.rangeedit === 'boolean') out.rangeedit = x.rangeedit;
  if (typeof x.colors === 'boolean') out.colors = x.colors;
  if (x.card === 'sm' || x.card === 'md' || x.card === 'lg') out.card = x.card;
  return Object.keys(out).length ? out : undefined;
}
/** `density` and `display` are the user's own choices; unset = the defaults of Settings > Display. */
export type Prefs = { order: string[]; hidden: string[]; width: Record<string, number>; density?: Density; display?: Partial<DisplayOpts>; /** the person turned the frozen first columns off (Display menu): they scroll, move and hide like the others */ unpinned?: boolean; /** the person's own conditional formatting rules (decision 2026-11-28) */ rules?: FormatRule[] };

export const EMPTY_PREFS: Prefs = { order: [], hidden: [], width: {} };
export const prefsKey = (screen: string, user: string) => `pmis.table.${screen}.${user}`;

/** Merge stored prefs with the current column list: unknown ids are dropped, new ones appended, forbidden ones removed. */
export function reconcile(p: Prefs, defs: ColDef[]): Prefs {
  const ok = new Set(defs.filter((d) => !d.forbidden).map((d) => d.id));
  const order = [...p.order.filter((id) => ok.has(id)), ...defs.filter((d) => ok.has(d.id) && !p.order.includes(d.id)).map((d) => d.id)];
  return { order, hidden: p.hidden.filter((id) => ok.has(id)), width: Object.fromEntries(Object.entries(p.width).filter(([id]) => ok.has(id))), ...(isDensity(p.density) ? { density: p.density } : {}), ...(cleanDisplay(p.display) ? { display: cleanDisplay(p.display) } : {}), ...(p.unpinned === true ? { unpinned: true } : {}), ...(cleanRules(p.rules) ? { rules: cleanRules(p.rules) } : {}) };
}

/** Visible columns in order; pinned (identity) columns always come first and cannot be hidden. */
export function visibleCols(p: Prefs, defs: ColDef[], auto: Record<string, number> = {}): (ColDef & { px: number })[] {
  const by = new Map(defs.map((d) => [d.id, d]));
  const all = p.order.map((id) => by.get(id)).filter((d): d is ColDef => !!d && !d.forbidden && (d.pinned || !p.hidden.includes(d.id)));
  // W8: the row number column (`rowno`) is always the first frozen column, whatever order was stored before it existed
  const pinned = all.filter((d) => d.pinned);
  return [...pinned.filter((d) => d.id === 'rowno'), ...pinned.filter((d) => d.id !== 'rowno'), ...all.filter((d) => !d.pinned)].map((d) => ({ ...d, px: p.width[d.id] ?? auto[d.id] ?? d.w }));
}

export function moveCol(p: Prefs, defs: ColDef[], id: string, delta: -1 | 1): Prefs {
  const free = p.order.filter((x) => !defs.find((d) => d.id === x)?.pinned);
  const i = free.indexOf(id), j = i + delta;
  if (i < 0 || j < 0 || j >= free.length) return p;
  [free[i], free[j]] = [free[j], free[i]];
  return { ...p, order: [...p.order.filter((x) => defs.find((d) => d.id === x)?.pinned), ...free] };
}
export function dropCol(p: Prefs, defs: ColDef[], id: string, onto: string): Prefs {
  const pinned = (x: string) => !!defs.find((d) => d.id === x)?.pinned;
  if (id === onto || pinned(id) || pinned(onto)) return p;
  const rest = p.order.filter((x) => x !== id);
  rest.splice(rest.indexOf(onto), 0, id);
  return { ...p, order: rest };
}
export const toggleCol = (p: Prefs, defs: ColDef[], id: string): Prefs =>
  defs.find((d) => d.id === id)?.pinned ? p : { ...p, hidden: p.hidden.includes(id) ? p.hidden.filter((x) => x !== id) : [...p.hidden, id] };
export const resizeCol = (p: Prefs, defs: ColDef[], id: string, px: number): Prefs => {
  const d = defs.find((x) => x.id === id);
  return d ? { ...p, width: { ...p.width, [id]: Math.round(Math.min(640, Math.max(d.min ?? 60, px))) } } : p;
};

export const AUTO_PAD = 20;      // cell padding (px-2 on both sides = 16) plus a little air
export const AUTO_HEAD_PAD = 14; // room for the resize handle next to the header label
export const AUTO_MAX = 360;     // default upper bound of an auto-sized column
export const AUTO_SAMPLE = 120;  // rows measured per column

/** Auto width of one column: the widest of the header and the sampled cells (a sample may carry extra pixels, e.g. the padding of a chip), plus padding, kept inside [min, max]. `measure` returns the pixel width of a text. */
export type FitSample = string | [text: string, extraPx: number];
export function fitWidth(def: ColDef, header: string, samples: FitSample[], measure: (text: string) => number): number {
  const head = measure(header) + AUTO_PAD + AUTO_HEAD_PAD;
  let body = 0;
  for (const s of samples.slice(0, AUTO_SAMPLE)) body = Math.max(body, Array.isArray(s) ? measure(s[0]) + s[1] + AUTO_PAD : measure(s) + AUTO_PAD);
  const lo = def.min ?? 60, hi = Math.max(lo, def.max ?? AUTO_MAX);
  return Math.round(Math.min(hi, Math.max(lo, head, body)));
}

/** Sticky offset (px from the inline start) of every pinned column, in order: the select box first, then the pinned columns one after the other. */
export function pinOffsets(cols: { id: string; px: number; pinned?: boolean }[], selW: number): Record<string, number> {
  const out: Record<string, number> = {};
  let x = selW;
  for (const c of cols) if (c.pinned) { out[c.id] = x; x += c.px; }
  return out;
}

/** Columns that start hidden (`off`) until the user turns them on. */
export const defaultHidden = (defs: ColDef[]) => defs.filter((d) => d.off).map((d) => d.id);

export const loadPrefs = (screen: string, user: string, defs: ColDef[]): Prefs => {
  const raw = loadPref<Partial<Prefs>>(prefsKey(screen, user), {});
  return reconcile({ ...EMPTY_PREFS, ...raw, width: raw.width ?? {}, hidden: raw.hidden ?? defaultHidden(defs), order: raw.order ?? [] }, defs);
};
export const storePrefs = (screen: string, user: string, p: Prefs) => savePref(prefsKey(screen, user), p);

/**
 * UX-13 phase 2: the preferences now live on the server. The browser key is the legacy store: read once to move it (idempotent import, the server copy
 * wins), no longer written (UX-13 phase 5); `loadPrefs` and `storePrefs` stay as the local helpers the tests use.
 */
export function legacyTablePrefs(user: string): Record<string, Prefs> {
  const out: Record<string, Prefs> = {};
  const head = 'pmis.table.', tail = `.${user}`;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(head) || !k.endsWith(tail) || k.length <= head.length + tail.length) continue;
      const v = loadPref<unknown>(k, null);
      if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) out[k.slice(head.length, k.length - tail.length)] = v as Prefs;
    }
  } catch { /* storage blocked */ }
  return out;
}

/** Server prefs for one screen, merged with the current columns the same way the browser copy is. */
export const prefsFromServer = (raw: Partial<Prefs>, defs: ColDef[]): Prefs =>
  reconcile({ ...EMPTY_PREFS, ...raw, width: raw.width ?? {}, hidden: raw.hidden ?? defaultHidden(defs), order: raw.order ?? [] }, defs);
