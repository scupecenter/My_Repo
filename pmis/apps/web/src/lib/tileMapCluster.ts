import type { MapMark } from './siteMap';
import { toScreen, type Size, type View } from './tileMap';

/** Below this zoom the pins are grouped; from it on every site is its own pin (about city scale). */
export const CLUSTER_BELOW_ZOOM = 12;
/** Side of a grouping cell on the screen, in pixels. */
export const CLUSTER_CELL_PX = 44;

export interface Cluster {
  key: string;
  x: number;
  y: number;
  marks: MapMark[];
  /** the colour with the most sites in the cluster (a tie goes to the first seen) */
  colour: string;
  /** how many sites of the cluster are late */
  late: number;
}
export type Placed = { kind: 'pin'; mark: MapMark; x: number; y: number } | { kind: 'cluster'; cluster: Cluster };

/**
 * The pins to draw. At a zoom below CLUSTER_BELOW_ZOOM the sites that fall in the same screen cell become one cluster (a count, the colour of the
 * majority, a red ring when any is late); a cell with one site stays a pin. From the zoom on, every site is a pin. Only what is near the screen is returned.
 */
export function place(marks: MapMark[], view: View, size: Size, below = CLUSTER_BELOW_ZOOM, cell = CLUSTER_CELL_PX): Placed[] {
  const grouped = view.zoom < below;
  const cells = new Map<string, { x: number; y: number; marks: MapMark[] }>();
  const out: Placed[] = [];
  for (const m of marks) {
    const p = toScreen(m.site.latitude as number, m.site.longitude as number, view, size);
    if (p.x < -20 || p.y < -20 || p.x > size.width + 20 || p.y > size.height + 20) continue;
    if (!grouped) { out.push({ kind: 'pin', mark: m, x: p.x, y: p.y }); continue; }
    const k = `${Math.floor(p.x / cell)}:${Math.floor(p.y / cell)}`;
    const c = cells.get(k);
    if (c) c.marks.push(m); else cells.set(k, { x: p.x, y: p.y, marks: [m] });
  }
  for (const [key, c] of cells) {
    if (c.marks.length === 1) { out.push({ kind: 'pin', mark: c.marks[0]!, x: c.x, y: c.y }); continue; }
    const n = new Map<string, number>();
    for (const m of c.marks) n.set(m.colour, (n.get(m.colour) ?? 0) + 1);
    let colour = c.marks[0]!.colour, best = 0;
    for (const [col, cnt] of n) if (cnt > best) { best = cnt; colour = col; }
    const x = c.marks.reduce((s, m) => s + toScreen(m.site.latitude as number, m.site.longitude as number, view, size).x, 0) / c.marks.length;
    const y = c.marks.reduce((s, m) => s + toScreen(m.site.latitude as number, m.site.longitude as number, view, size).y, 0) / c.marks.length;
    out.push({ kind: 'cluster', cluster: { key, x, y, marks: c.marks, colour, late: c.marks.filter((m) => m.site.late).length } });
  }
  return out;
}

/** One entry of the colour legend: the colour, its label and how many sites carry it. */
export interface LegendItem { category: string; label: string; colour: string; count: number }
