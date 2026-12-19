import type { GanttModel } from './gantt';
import { pos } from './gantt';

export type GanttZoom = 'fit' | 'quarter' | 'month' | 'week' | 'day';
/** Pixels per day of the ruler at each zoom level; `fit` fills the card instead. */
export const ZOOM_PX: Record<Exclude<GanttZoom, 'fit'>, number> = { quarter: 2, month: 6, week: 20, day: 48 };
export const ZOOMS: GanttZoom[] = ['fit', 'quarter', 'month', 'week', 'day'];

/** The width in pixels of the ruler for a zoom level, or null when it should fit the card. */
export function zoomWidth(m: Pick<GanttModel, 'min' | 'max'>, zoom: GanttZoom): number | null {
  if (zoom === 'fit') return null;
  return Math.max(Math.round((m.max - m.min + 1) * ZOOM_PX[zoom]), 320);
}

const esc = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] ?? c);
const iso = (d: number) => new Date(d * 86_400_000).toISOString().slice(0, 10);

/** A static picture of the timeline (names, baseline, planned and actual dates, the today line) as an SVG text, for the image export. */
export function ganttSvg(m: GanttModel, name: (code: string) => string, labels: { baseline: string; planned: string; actual: string; today: string }): string {
  const LEFT = 200, W = 900, ROW = 26, TOP = 34, H = TOP + m.rows.length * ROW + 30;
  const x = (d: number) => Math.round(LEFT + (pos(m, d) / 100) * (W - LEFT - 20));
  const parts: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="sans-serif" font-size="12">`, `<rect width="${W}" height="${H}" fill="#ffffff"/>`];
  parts.push(`<text x="${LEFT}" y="16" fill="#555">${esc(iso(m.min))}</text><text x="${W - 20}" y="16" text-anchor="end" fill="#555">${esc(iso(m.max))}</text>`);
  m.rows.forEach((r, i) => {
    const y = TOP + i * ROW + ROW / 2;
    parts.push(`<text x="8" y="${y + 4}" fill="#111">${esc(name(r.code))}</text><line x1="${LEFT}" y1="${y}" x2="${W - 20}" y2="${y}" stroke="#e5e5e5"/>`);
    if (r.baseline !== null) parts.push(`<circle cx="${x(r.baseline)}" cy="${y}" r="5" fill="#fff" stroke="#888" stroke-width="2"><title>${esc(labels.baseline)} ${iso(r.baseline)}</title></circle>`);
    if (r.planned !== null) parts.push(`<circle cx="${x(r.planned)}" cy="${y}" r="5" fill="#fff" stroke="#0f766e" stroke-width="2"><title>${esc(labels.planned)} ${iso(r.planned)}</title></circle>`);
    if (r.actual !== null) parts.push(`<circle cx="${x(r.actual)}" cy="${y}" r="5" fill="#0f766e"><title>${esc(labels.actual)} ${iso(r.actual)}</title></circle>`);
  });
  if (m.today !== null) parts.push(`<line x1="${x(m.today)}" y1="${TOP - 6}" x2="${x(m.today)}" y2="${H - 24}" stroke="#be123c"/><text x="${x(m.today)}" y="${H - 8}" text-anchor="middle" fill="#be123c">${esc(labels.today)}</text>`);
  parts.push('</svg>');
  return parts.join('');
}

/** Download the picture as a PNG (drawn through a canvas); where the browser cannot draw it, the SVG itself is saved. */
export function downloadGantt(svg: string, filename: string): void {
  const save = (blob: Blob, name: string) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
  const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = img.width * 2; c.height = img.height * 2;
    const g = c.getContext('2d');
    if (!g) { save(svgBlob, `${filename}.svg`); return; }
    g.scale(2, 2); g.drawImage(img, 0, 0);
    c.toBlob((b) => save(b ?? svgBlob, b ? `${filename}.png` : `${filename}.svg`), 'image/png');
  };
  img.onerror = () => save(svgBlob, `${filename}.svg`);
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
