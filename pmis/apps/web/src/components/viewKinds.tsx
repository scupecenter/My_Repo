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
