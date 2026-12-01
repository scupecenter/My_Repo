import { BarChart3, CalendarDays, CalendarRange, Columns3, Grid3x3, Images, Map as MapIcon, Rss, Sigma, Table2, TableProperties } from 'lucide-react';
import type { TFunction } from 'i18next';
import type { ViewOption } from './LayoutPanel';

/**
 * The one definition of the data views a screen can offer in its Layout panel (V-1, on the V1 decision of 2026-11-27 and FR-12): each kind has one
 * name, one hint and one icon, so Sites and every register say the same thing for the same view. A screen lists which kinds it offers and the
 * test id of each (every item keeps the test id its layout button had); a hint key can be replaced where the meaning differs (the timeline reads
 * the site dates on Sites and the date fields of the register on a register). Screens whose views are not these kinds (My Work, the media library)
 * keep their own options.
 */
export type ViewKind = 'list' | 'wide' | 'grid' | 'board' | 'gallery' | 'feed' | 'map' | 'chart' | 'pivot' | 'matrix' | 'calendar' | 'timeline';

const KINDS: Record<ViewKind, { label: string; hint: string; icon: JSX.Element }> = {
  list: { label: 'view.list', hint: 'view.list_hint', icon: <Table2 size={14} /> },
  wide: { label: 'sites.wide', hint: 'view.wide_hint', icon: <TableProperties size={14} /> },
  grid: { label: 'view.grid', hint: 'view.grid_hint', icon: <Grid3x3 size={14} /> },
  board: { label: 'board.board', hint: 'view.board_hint', icon: <Columns3 size={14} /> },
  gallery: { label: 'view.gallery', hint: 'view.gallery_hint', icon: <Images size={14} /> },
  feed: { label: 'view.feed', hint: 'view.feed_hint', icon: <Rss size={14} /> },
  map: { label: 'sites.map', hint: 'view.map_hint', icon: <MapIcon size={14} /> },
  chart: { label: 'chartv.title', hint: 'view.chart_hint', icon: <BarChart3 size={14} /> },
  pivot: { label: 'regviews.pivot_title', hint: 'view.pivot_hint', icon: <Sigma size={14} /> },
  matrix: { label: 'riskmx.title', hint: 'view.matrix_hint', icon: <Grid3x3 size={14} /> },
  calendar: { label: 'calview.title', hint: 'view.calendar_hint', icon: <CalendarDays size={14} /> },
  timeline: { label: 'timeline.title', hint: 'view.timeline_hint', icon: <CalendarRange size={14} /> },
};

export type ViewItem = { kind: ViewKind; testid: string; hint?: string };

/** The Layout panel options of the listed kinds, in the order given. */
export const viewOptions = (t: TFunction, items: ViewItem[]): ViewOption[] =>
  items.map(({ kind, testid, hint }) => {
    const k = KINDS[kind];
    return { id: kind, label: t(k.label), hint: t(hint ?? k.hint), icon: k.icon, testid };
  });

/**
 * What a saved view keeps of the layout (V-1): the layout itself and the options that belong to it (the board's grouping and swimlane, the chart axes,
 * the pivot rows, columns and measure, the calendar field, the timeline fields), one definition for every screen that saves views. The options of a
 * layout that is not on are saved empty, so a view never carries the leftovers of another layout.
 */
const OPTION_KEYS = {
  board: ['board_by', 'lane'],
  chart: ['chx', 'chm', 'chk'],
  pivot: ['pvr', 'pvc', 'pvm'],
  calendar: ['calf'],
  timeline: ['tl'],
} as const satisfies Partial<Record<ViewKind, readonly string[]>>;

type OptionKey = (typeof OPTION_KEYS)[keyof typeof OPTION_KEYS][number];
export type LayoutKey = 'layout' | OptionKey;
export const LAYOUT_KEYS: readonly LayoutKey[] = ['layout', ...Object.values(OPTION_KEYS).flat()];
export type SavedLayout = Partial<Record<LayoutKey, string>>;

/** The empty layout part of a saved view. */
export const layoutEmpty = (): Record<LayoutKey, string> => Object.fromEntries(LAYOUT_KEYS.map((k) => [k, ''])) as Record<LayoutKey, string>;

/** The layout part of a saved view for the layout that is on; `get` reads a URL param. The list layout is saved as empty. */
export const layoutSaved = (kind: ViewKind, get: (key: string) => string | null | undefined): Record<LayoutKey, string> => {
  const own = (OPTION_KEYS as Record<string, readonly string[]>)[kind] ?? [];
  return Object.fromEntries(LAYOUT_KEYS.map((k) => [k, k === 'layout' ? (kind === 'list' ? '' : kind) : own.includes(k) ? (get(k) ?? '') : ''])) as Record<LayoutKey, string>;
};

/** The URL params that apply the layout part of a saved view. */
export const layoutParams = (v: Record<string, unknown>): Record<LayoutKey, string> =>
  Object.fromEntries(LAYOUT_KEYS.map((k) => [k, String(v[k] ?? '')])) as Record<LayoutKey, string>;

/** The saved layout of a Site Master menu view: only the list and the wide table exist there, as `list` or `wide`. */
export const menuLayoutSaved = (wide: boolean): 'wide' | 'list' => (wide ? 'wide' : 'list');
/** The `layout` param a saved Site Master menu view applies: wide, or empty for the list. */
export const menuLayoutParam = (saved: unknown): 'wide' | '' => (saved === 'wide' ? 'wide' : '');
