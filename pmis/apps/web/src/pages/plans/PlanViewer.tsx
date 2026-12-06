import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, Link } from 'react-router-dom';
import { planFileUrl, useAddMarkup, useMovePin, usePlanSheet, useRemoveMarkup, useRemovePin, useSetPin, useSiteSnags, type PlanMarkup, type PlanPin } from '@/api/plans';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

type Tool = 'pan' | 'pin' | 'rect' | 'ellipse' | 'arrow' | 'freehand';
type Pt = { x: number; y: number };

/**
 * PM-1 (contract 0.15.2400): the plan viewer. A PDF page or image with a pin and markup overlay: tap to pin an
 * existing snag, drag a pin to move it, draw rectangles, ellipses, arrows and freehand. Touch-first, premium.
 */
export function PlanViewer() {
  const { sheetId = '' } = useParams();
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePlanSheet(sheetId);
  const snags = useSiteSnags(q.data?.sheet.site_id);
  const setPin = useSetPin();
  const movePin = useMovePin();
  const removePin = useRemovePin();
  const addMarkup = useAddMarkup();
  const removeMarkup = useRemoveMarkup();

  const [tool, setTool] = useState<Tool>('pan');
  const [page, setPage] = useState(1);
  const [color, setColor] = useState('#e11d48');
  const [pending, setPending] = useState<Pt | null>(null); // a tap waiting for the snag picker
  const [snagId, setSnagId] = useState('');
  const [reasonFor, setReasonFor] = useState<{ kind: 'pin' | 'markup' | 'draw'; id?: string; points?: Pt[] } | null>(null);
  const [drag, setDrag] = useState<{ id: string } | null>(null);
  const [kbMove, setKbMove] = useState<{ id: string; x: number; y: number } | null>(null); // a pin being moved with the arrow keys
  const [kbNote, setKbNote] = useState(''); // announced in the live region while a pin moves
  const [draft, setDraft] = useState<Pt[]>([]);
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  const sheet = q.data?.sheet;
  const mime = sheet?.mime_type ?? '';
  const pins = (q.data?.pins ?? []).filter((p) => p.page_no === page);
  const markups = (q.data?.markups ?? []).filter((m) => m.page_no === page);

  // Render the plan: PDF through pdfjs (client-side, per the agreed approach), images straight into a canvas-sized box.
  useEffect(() => {
    let dead = false;
    const el = canvasRef.current;
    if (!el || !sheet) return;
    const draw = (source: CanvasImageSource, w: number, h: number) => {
      if (dead) return;
      el.width = w; el.height = h;
      el.getContext('2d')?.drawImage(source, 0, 0, w, h);
      setSize({ w, h });
    };
    if (mime === 'application/pdf') {
      void (async () => {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
        const doc = await pdfjs.getDocument(planFileUrl(sheetId)).promise;
        const p = await doc.getPage(Math.min(page, doc.numPages));
        const vp = p.getViewport({ scale: 1.6 });
        await p.render({ canvasContext: el.getContext('2d')!, viewport: vp }).promise;
        if (!dead) setSize({ w: vp.width, h: vp.height });
      })().catch(() => toast(t('plans.load_failed')));
    } else {
      const img = new Image();
      img.onload = () => draw(img, img.naturalWidth, img.naturalHeight);
      img.onerror = () => toast(t('plans.load_failed'));
      img.src = planFileUrl(sheetId);
    }
    return () => { dead = true; };
  }, [sheetId, sheet, page, mime, toast, t]);

  const toRel = useCallback((e: React.PointerEvent): Pt => {
    const r = boxRef.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  }, []);

  const onDown = (e: React.PointerEvent) => {
    if (tool === 'pan') return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const pt = toRel(e);
    if (tool === 'pin') { setPending(pt); setSnagId(''); return; }
    setDraft([pt]);
  };
  const onMove = (e: React.PointerEvent) => {
    const pt = toRel(e);
    if (drag) { movePin.mutate({ pinId: drag.id, sheetId, x: pt.x, y: pt.y, page_no: page, reason: t('plans.moved_reason') }); setDrag(null); return; }
    if (!draft.length) return;
    if (tool === 'freehand') setDraft((d) => [...d, pt]);
    else setDraft((d) => [d[0], pt]);
  };
  const onUp = () => {
    if (!draft.length) return;
    if (tool === 'rect' || tool === 'ellipse' || tool === 'arrow' || tool === 'freehand') {
      if (draft.length >= 2) setReasonFor({ kind: 'draw', points: draft });
    }
    setDraft([]);
  };

  const pinAt = (p: PlanPin) => ({ left: `${p.x * 100}%`, top: `${p.y * 100}%` });

  // Keyboard alternative to dragging a pin: an arrow key starts moving the focused pin (Shift = 5x step), Enter places it, Esc cancels.
  const onPinKey = (e: React.KeyboardEvent, p: PlanPin) => {
    if (e.key === 'Enter' && kbMove?.id === p.id) {
      e.preventDefault();
      movePin.mutate({ pinId: p.id, sheetId, x: kbMove.x, y: kbMove.y, page_no: page, reason: t('plans.moved_reason') });
      setKbNote(t('plans.moved_at', { x: Math.round(kbMove.x * 100), y: Math.round(kbMove.y * 100) }));
      setKbMove(null);
      return;
    }
    if (e.key === 'Escape' && kbMove?.id === p.id) {
      e.preventDefault();
      setKbMove(null);
      setKbNote(t('plans.move_cancelled'));
      return;
    }
    const step = e.shiftKey ? 0.05 : 0.01;
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const dd = d[e.key];
    if (!dd) return;
    e.preventDefault();
    e.stopPropagation();
    const cur = kbMove?.id === p.id ? kbMove : { id: p.id, x: p.x, y: p.y };
    const nx = Math.min(1, Math.max(0, cur.x + dd[0]));
    const ny = Math.min(1, Math.max(0, cur.y + dd[1]));
    setKbMove({ id: p.id, x: nx, y: ny });
    setKbNote(t('plans.moving_at', { x: Math.round(nx * 100), y: Math.round(ny * 100) }));
  };
  const pathOf = (m: PlanMarkup | { kind: string; points: Pt[]; color?: string }) => {
    const [a, b] = m.points;
    if (m.kind === 'freehand') return <polyline points={m.points.map((p) => `${p.x * size.w},${p.y * size.h}`).join(' ')} fill="none" stroke={m.color ?? color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />;
    if (!a || !b) return null;
    const x = Math.min(a.x, b.x) * size.w, y = Math.min(a.y, b.y) * size.h, w = Math.abs(a.x - b.x) * size.w, h = Math.abs(a.y - b.y) * size.h;
    if (m.kind === 'rect') return <rect x={x} y={y} width={w} height={h} fill="none" stroke={m.color ?? color} strokeWidth={3} />;
    if (m.kind === 'ellipse') return <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} fill="none" stroke={m.color ?? color} strokeWidth={3} />;
    const x1 = a.x * size.w, y1 = a.y * size.h, x2 = b.x * size.w, y2 = b.y * size.h;
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const head = (s: 1 | -1) => `${x2 - 14 * Math.cos(ang + s * 0.45)},${y2 - 14 * Math.sin(ang + s * 0.45)}`;
    return <g stroke={m.color ?? color} strokeWidth={3} fill="none" strokeLinecap="round"><line x1={x1} y1={y1} x2={x2} y2={y2} /><polyline points={`${head(1)} ${x2},${y2} ${head(-1)}`} /></g>;
  };

  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="plan-error">{errText(q.error, t)}</p>;
  if (!sheet) return <p className="text-mute">{t('common.loading')}</p>;
  const pages = sheet.page_count;
  return (
    <div className="space-y-3" data-testid="page-plan-viewer">
      <div className="flex flex-wrap items-center gap-2">
        <Link to={`/sites/${sheet.site_id}/plans`} className="btn">{t('plans.back')}</Link>
        <h1 className="text-lg font-bold">{sheet.title}</h1>
        <div className="ms-auto flex flex-wrap items-center gap-1" role="toolbar" aria-label={t('plans.tools')}>
          {(['pan', 'pin', 'rect', 'ellipse', 'arrow', 'freehand'] as Tool[]).map((k) => (
            <button key={k} type="button" data-testid={`tool-${k}`} className={`btn min-h-11 ${tool === k ? 'btn-accent' : ''}`} onClick={() => setTool(k)}>{t(`plans.tool_${k}`)}</button>
          ))}
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-11 w-11" data-testid="tool-color" aria-label={t('plans.color')} />
        </div>
      </div>
      {pages > 1 && (
        <div className="flex items-center gap-2" data-testid="plan-pages">
          <button type="button" className="btn min-h-11" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('common.back')}</button>
          <span className="text-sm">{page} / {pages}</span>
          <button type="button" className="btn min-h-11" disabled={page >= pages} onClick={() => setPage(page + 1)}>{t('common.next')}</button>
        </div>
      )}
      <div ref={boxRef} className="relative inline-block max-w-full touch-none select-none overflow-auto rounded-xl shadow-lg" style={{ maxWidth: '100%' }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} data-testid="plan-canvas-box">
        <canvas ref={canvasRef} className="block max-w-full" data-testid="plan-canvas" style={{ width: size.w ? `${size.w}px` : '100%' }} />
        {size.w > 0 && (
          <svg className="pointer-events-none absolute inset-0" width={size.w} height={size.h} data-testid="plan-overlay">
            {markups.map((m) => <g key={m.id} onDoubleClick={() => setReasonFor({ kind: 'markup', id: m.id })}>{pathOf(m)}</g>)}
            {draft.length > 1 && pathOf({ kind: tool, points: draft })}
          </svg>
        )}
        {pins.map((p) => (
          <button key={p.id} type="button" data-testid={`pin-${p.id}`} title={`${p.snag_title} (${p.snag_status})`}
            className="absolute flex h-9 w-9 -translate-x-1/2 -translate-y-full items-center justify-center rounded-full bg-red-600 text-sm font-bold text-white shadow-md ring-2 ring-white"
            style={kbMove?.id === p.id ? { left: `${kbMove.x * 100}%`, top: `${kbMove.y * 100}%` } : pinAt(p)}
            onPointerDown={(e) => { if (tool === 'pan') { e.stopPropagation(); setDrag({ id: p.id }); } }}
            onKeyDown={(e) => onPinKey(e, p)}
            onClick={(e) => { e.stopPropagation(); }}
            onDoubleClick={() => setReasonFor({ kind: 'pin', id: p.id })}>
            !
          </button>
        ))}
        {pending && <span className="absolute h-9 w-9 -translate-x-1/2 -translate-y-full rounded-full bg-accent/60 ring-2 ring-white" style={{ left: `${pending.x * 100}%`, top: `${pending.y * 100}%` }} data-testid="pin-pending" />}
        <span className="sr-only" role="status" aria-live="polite" data-testid="pin-kb-note">{kbNote}</span>
      </div>
      {pending && (
        <div className="card fixed inset-x-2 bottom-2 z-30 space-y-3 p-4 shadow-xl md:inset-x-auto md:start-1/2 md:w-96 md:-translate-x-1/2" data-testid="snag-picker">
          <h2 className="font-bold">{t('plans.pick_snag')}</h2>
          <select className="input min-h-11 w-full" data-testid="snag-select" value={snagId} onChange={(e) => setSnagId(e.target.value)}>
            <option value="">{t('plans.pick_snag_ph')}</option>
            {(snags.data?.items ?? []).map((s) => <option key={s.id} value={s.id}>{s.title} · {s.severity}</option>)}
          </select>
          <div className="flex gap-2">
            <button type="button" className="btn btn-accent min-h-11" data-testid="snag-confirm" disabled={!snagId || setPin.isPending}
              onClick={() => setReasonFor({ kind: 'pin', points: [pending] })}>{t('common.save')}</button>
            <button type="button" className="btn min-h-11" data-testid="snag-cancel" onClick={() => setPending(null)}>{t('common.cancel')}</button>
          </div>
        </div>
      )}
      {reasonFor && (
        <FormDialog open onClose={() => setReasonFor(null)} testid="plan-reason" title={t('plans.reason_title')} busy={setPin.isPending || addMarkup.isPending || removePin.isPending || removeMarkup.isPending}
          error={(setPin.error || addMarkup.error || removePin.error || removeMarkup.error) ? errText((setPin.error ?? addMarkup.error ?? removePin.error ?? removeMarkup.error) as Error, t) : null}
          onSubmit={(reason) => {
            if (reasonFor.kind === 'draw' && reasonFor.points) {
              addMarkup.mutate({ sheetId, kind: tool as PlanMarkup['kind'], points: reasonFor.points, color, page_no: page, reason }, { onSuccess: () => setReasonFor(null) });
            } else if (reasonFor.kind === 'pin' && reasonFor.points && pending) {
              setPin.mutate({ sheetId, snag_id: snagId, x: pending.x, y: pending.y, page_no: page, reason }, { onSuccess: () => { setReasonFor(null); setPending(null); toast(t('settings.audited')); } });
            } else if (reasonFor.kind === 'pin' && reasonFor.id) {
              removePin.mutate({ pinId: reasonFor.id, sheetId, reason }, { onSuccess: () => setReasonFor(null) });
            } else if (reasonFor.kind === 'markup' && reasonFor.id) {
              removeMarkup.mutate({ markupId: reasonFor.id, sheetId, reason }, { onSuccess: () => setReasonFor(null) });
            }
          }} />
      )}
    </div>
  );
}
