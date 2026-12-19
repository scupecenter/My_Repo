import { Minus, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UiMap } from '@/api/mapSettings';
import type { MapMark } from '@/lib/siteMap';
import { googleTileTemplate } from '@/lib/googleMaps';
import { CLUSTER_BELOW_ZOOM, place, type LegendItem } from '@/lib/tileMapCluster';
import { fitView, fromScreen, pan, tileUrl, toScreen, visibleTiles, zoomAt, type Size, type View } from '@/lib/tileMap';

/**
 * The site map on real tiles (field mode phase 2, migration 0412; Google Maps layer, migration 9635): square tiles from the admin's same-origin template,
 * or from Google through this server when Google is the chosen tile source, the sites as pins on top. No library.
 * Drag to pan, wheel or the + / - buttons to zoom, arrow keys and + / - on the focused map. A pin opens the same site drawer as the outline map.
 * `resetKey` refits the view to the pins (the "Reset view" button of the toolbar).
 * MAPS-GOOGLE-PROVIDER (migration 8900): `onPick` turns a click on the empty map into a point (click-to-pin, drawn as `picked`), `line` draws a road route on top of the tiles.
 */
export function TileMap({ marks, cfg, height, label, resetKey, tip, onOpen, legend = [], testid = 'tile-map', onPick, picked = null, line = [] }: {
  marks: MapMark[]; cfg: UiMap; height: number | string; label: string; resetKey: number; tip: (m: MapMark) => string; onOpen: (siteId: string) => void; legend?: LegendItem[]; testid?: string;
  onPick?: (p: { lat: number; lon: number }) => void; picked?: { lat: number; lon: number } | null; line?: { lat: number; lon: number }[];
}) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 800, height: 520 });
  const start = useMemo<View>(() => ({ lat: cfg.center_lat, lon: cfg.center_lon, zoom: cfg.default_zoom }), [cfg.center_lat, cfg.center_lon, cfg.default_zoom]);
  const points = useMemo(() => marks.map((m) => ({ lat: m.site.latitude as number, lon: m.site.longitude as number })), [marks]);
  const [view, setView] = useState<View>(start);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [failed, setFailed] = useState(0);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setSize({ width: el.clientWidth || 800, height: el.clientHeight || 520 }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // fit the pins on opening, when the set of pins or the limits change, and on "Reset view"
  const pointsKey = points.map((p) => `${p.lat},${p.lon}`).join('|');
  const fitKey = `${pointsKey}#${resetKey}#${cfg.min_zoom}#${cfg.max_zoom}`;
  const [lastFit, setLastFit] = useState('');
  if (lastFit !== fitKey) { // derived during render: re-fit once per change of the pins or limits, never on resize while panning
    setLastFit(fitKey);
    setView(fitView(points, size, start, cfg.min_zoom, cfg.max_zoom));
  }

  const tiles = useMemo(() => visibleTiles(view, size), [view, size]);
  // the tile pictures: the self-hosted template, or the Google layer through this server when Google is the chosen tile source
  const template = cfg.tile_source === 'google' ? googleTileTemplate(cfg.google_layer) : cfg.tile_url;
  const attribution = cfg.attribution || (cfg.tile_source === 'google' ? '© Google' : '');
  const placed = useMemo(() => place(marks, view, size, CLUSTER_BELOW_ZOOM), [marks, view, size]);
  const zoom = (d: number, px?: number, py?: number) => setView((v) => zoomAt(v, d, cfg.min_zoom, cfg.max_zoom, size, px, py));
  const key = (e: React.KeyboardEvent) => {
    const step = 80;
    if (e.key === 'ArrowLeft') setView((v) => pan(v, step, 0));
    else if (e.key === 'ArrowRight') setView((v) => pan(v, -step, 0));
    else if (e.key === 'ArrowUp') setView((v) => pan(v, 0, step));
    else if (e.key === 'ArrowDown') setView((v) => pan(v, 0, -step));
    else if (e.key === '+' || e.key === '=') zoom(1);
    else if (e.key === '-') zoom(-1);
    else return;
    e.preventDefault();
  };

  return (
    <div ref={box} className="relative select-none overflow-hidden bg-lockBg" style={{ height, touchAction: 'none' }} data-testid={testid} role="region" aria-label={label} tabIndex={0}
      onKeyDown={key}
      onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, moved: false }; try { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* synthetic pointer (tests): drag still works without capture */ } }}
      onPointerMove={(e) => {
        const d = drag.current; if (!d) return;
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
        d.x = e.clientX; d.y = e.clientY;
        setView((v) => pan(v, dx, dy));
      }}
      onPointerUp={(e) => {
        const d = drag.current; drag.current = null;
        if (d && !d.moved && onPick) { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); onPick(fromScreen(e.clientX - r.left, e.clientY - r.top, view, size)); }
      }} onPointerCancel={() => { drag.current = null; }}
      onWheel={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); zoom(e.deltaY < 0 ? 1 : -1, e.clientX - r.left, e.clientY - r.top); }}>
      {tiles.map((tl) => (
        <img key={`${tl.z}/${tl.x}/${tl.y}/${tl.left}`} src={tileUrl(template, tl)} alt="" draggable={false} loading="lazy" width={256} height={256} data-testid="tile"
          onError={() => setFailed((n) => n + 1)} className="pointer-events-none absolute max-w-none" style={{ left: tl.left, top: tl.top }} />
      ))}
      {line.length > 1 && (
        <svg className="pointer-events-none absolute inset-0" width="100%" height="100%" aria-hidden="true" data-testid="tile-route-line">
          <polyline fill="none" stroke="#1a73e8" strokeWidth={4} strokeLinejoin="round" strokeLinecap="round" opacity={0.85}
            points={line.map((q) => { const s = toScreen(q.lat, q.lon, view, size); return `${s.x.toFixed(1)},${s.y.toFixed(1)}`; }).join(' ')} />
        </svg>
      )}
      {picked && (() => { const s = toScreen(picked.lat, picked.lon, view, size); return (
        <span data-testid="tile-picked" className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-full rounded-full border-2 border-white bg-[#ea4335] shadow" style={{ left: s.x, top: s.y, borderBottomLeftRadius: 0, transform: 'translate(-50%, -100%) rotate(-45deg)' }} />
      ); })()}
      {placed.map((p) => p.kind === 'cluster' ? (
        <button key={`c${p.cluster.key}`} type="button" data-testid="tile-cluster" title={t('tileMap.cluster_tip', { n: p.cluster.marks.length })} aria-label={t('tileMap.cluster_tip', { n: p.cluster.marks.length })}
          onClick={(e) => { e.stopPropagation(); zoom(2, p.cluster.x, p.cluster.y); }} onPointerDown={(e) => e.stopPropagation()}
          className={`absolute flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 text-xs font-bold text-white shadow ${p.cluster.late > 0 ? 'border-late' : 'border-white'}`}
          style={{ left: p.cluster.x, top: p.cluster.y, background: p.cluster.colour }}><span className="tnum">{p.cluster.marks.length}</span></button>
      ) : (
        <button key={p.mark.site.id} type="button" data-testid={`tile-pin-${p.mark.site.site_code}`} title={tip(p.mark)} aria-label={p.mark.site.site_code}
          onClick={(e) => { e.stopPropagation(); onOpen(p.mark.site.id); }} onPointerDown={(e) => e.stopPropagation()}
          className={`absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 ${p.mark.site.late ? 'border-late' : 'border-white'} shadow`}
          style={{ left: p.x, top: p.y, background: p.mark.colour }} />
      ))}
      {view.zoom < CLUSTER_BELOW_ZOOM && legend.length > 0 && (
        <ul className="absolute bottom-2 start-2 max-h-40 overflow-auto rounded bg-white/90 px-2 py-1 text-xs text-ink shadow" data-testid="tile-legend" aria-label={t('tileMap.legend')} onPointerDown={(e) => e.stopPropagation()}>
          {legend.map((l) => (
            <li key={l.category} className="flex items-center gap-1.5" data-testid={`tile-legend-${l.category}`}>
              <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: l.colour }} aria-hidden="true" />
              <span>{l.label}</span><span className="tnum text-mute">{l.count}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="absolute end-2 top-2 flex flex-col gap-1" onPointerDown={(e) => e.stopPropagation()}>
        <button type="button" className="btn px-2 py-1" aria-label={t('tileMap.zoom_in')} data-testid="tile-zoom-in" disabled={view.zoom >= cfg.max_zoom} onClick={() => zoom(1)}><Plus size={14} /></button>
        <button type="button" className="btn px-2 py-1" aria-label={t('tileMap.zoom_out')} data-testid="tile-zoom-out" disabled={view.zoom <= cfg.min_zoom} onClick={() => zoom(-1)}><Minus size={14} /></button>
      </div>
      {failed > 0 && tiles.length > 0 && failed >= tiles.length && <p role="status" data-testid="tile-missing" className="absolute start-2 top-2 rounded bg-waitBg px-2 py-1 text-xs text-waitInk">{t('tileMap.missing')}</p>}
      {attribution && <p className="absolute bottom-0 end-0 rounded-ss bg-white/80 px-1.5 py-0.5 text-[10px] text-ink" data-testid="tile-attribution">{attribution}</p>}
    </div>
  );
}
