import { Archive, MoveUpRight, Pen, Slash, Square, Circle, Type, Undo2, Trash2, Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetWhiteboardEnabled, useWhiteboardOps, useWhiteboards, useWhiteboardSettings, type Whiteboard, type WhiteboardElement } from '@/api/whiteboards';

/**
 * FT-37 (contract 0.15.8075): the whiteboard — a personal visual canvas. Freehand pen, lines, arrows, rectangles, ellipses and text on a
 * 1200x800 SVG canvas; saved under a title and reopened later. Everything here is the caller's own. Pointer Events only, no animation
 * (reduced-motion safe); the same drag works with touch and mouse, in both directions (RTL included). The drawing reuses the drag pattern
 * of AnnotatePhoto (item 14).
 */
const W = 1200, H = 800;
const COLORS = ['#111827', '#e11d48', '#1d4ed8', '#047857', '#d97706', '#7c3aed'];
type Tool = 'pen' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text';
type El = WhiteboardElement;

function Shape({ e }: { e: El }) {
  const common = { stroke: e.color, strokeWidth: e.width ?? 2, fill: 'none', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  switch (e.kind) {
    case 'pen':
      return <polyline points={(e.points ?? []).map((p) => `${p.x},${p.y}`).join(' ')} {...common} />;
    case 'line':
      return <line x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2} {...common} />;
    case 'arrow': {
      const head = (e.width ?? 2) * 5;
      const ang = Math.atan2((e.y2 ?? 0) - (e.y1 ?? 0), (e.x2 ?? 0) - (e.x1 ?? 0));
      const hx = e.x2 ?? 0, hy = e.y2 ?? 0;
      const p1 = `${hx - head * Math.cos(ang - Math.PI / 6)},${hy - head * Math.sin(ang - Math.PI / 6)}`;
      const p2 = `${hx - head * Math.cos(ang + Math.PI / 6)},${hy - head * Math.sin(ang + Math.PI / 6)}`;
      return <g {...common}><line x1={e.x1} y1={e.y1} x2={hx} y2={hy} /><polygon points={`${hx},${hy} ${p1} ${p2}`} fill={e.color} stroke="none" /></g>;
    }
    case 'rect':
      return <rect x={Math.min(e.x1 ?? 0, e.x2 ?? 0)} y={Math.min(e.y1 ?? 0, e.y2 ?? 0)} width={Math.abs((e.x2 ?? 0) - (e.x1 ?? 0))} height={Math.abs((e.y2 ?? 0) - (e.y1 ?? 0))} {...common} />;
    case 'ellipse':
      return <ellipse cx={((e.x1 ?? 0) + (e.x2 ?? 0)) / 2} cy={((e.y1 ?? 0) + (e.y2 ?? 0)) / 2} rx={Math.abs((e.x2 ?? 0) - (e.x1 ?? 0)) / 2} ry={Math.abs((e.y2 ?? 0) - (e.y1 ?? 0)) / 2} {...common} />;
    case 'text':
      return <text x={e.x} y={e.y} fill={e.color} fontSize={e.size ?? 18}>{e.text}</text>;
    default:
      return null;
  }
}

export function WhiteboardPage() {
  const { t } = useTranslation();
  const list = useWhiteboards();
  const settings = useWhiteboardSettings();
  const ops = useWhiteboardOps();
  const setEnabled = useSetWhiteboardEnabled();
  const svgRef = useRef<SVGSVGElement>(null);
  const [board, setBoard] = useState<Whiteboard | null>(null);
  const [title, setTitle] = useState('');
  const [elements, setElements] = useState<El[]>([]);
  const [draft, setDraft] = useState<El | null>(null);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState(COLORS[0]!);
  const [width, setWidth] = useState(3);
  const [text, setText] = useState('');
  const [textSize, setTextSize] = useState(18);
  const [reason, setReason] = useState('');
  const start = useRef<{ x: number; y: number } | null>(null);

  const enabled = list.data?.enabled ?? true;
  const canEdit = settings.data?.can_edit ?? false;

  const point = (e: React.PointerEvent): { x: number; y: number } => {
    const r = svgRef.current!.getBoundingClientRect();
    const w = r.width || W; // jsdom and hidden layouts report a zero rect
    const h = r.height || H;
    return { x: Math.round(((e.clientX - r.left) / w) * W), y: Math.round(((e.clientY - r.top) / h) * H) };
  };
  const down = (e: React.PointerEvent) => {
    if (!enabled) return;
    // jsdom has no pointer capture; guard for tests and older browsers
    const t = e.target as Element;
    if (typeof t.setPointerCapture === 'function') {
      try { t.setPointerCapture(e.pointerId); } catch { /* not an active pointer in jsdom */ }
    }
    const p = point(e);
    if (tool === 'text') {
      const v = text.trim();
      if (v) setElements((es) => [...es, { kind: 'text', color, x: p.x, y: p.y, size: textSize, text: v } as El]);
      return;
    }
    start.current = p;
    if (tool === 'pen') setDraft({ kind: 'pen', color, width, points: [p] } as El);
    else setDraft({ kind: tool, color, width, x1: p.x, y1: p.y, x2: p.x, y2: p.y } as El);
  };
  const move = (e: React.PointerEvent) => {
    if (!start.current || !draft) return;
    const p = point(e);
    if (draft.kind === 'pen') setDraft({ ...draft, points: [...(draft.points ?? []), p] });
    else setDraft({ ...draft, x2: p.x, y2: p.y });
  };
  const up = () => {
    if (draft && start.current) {
      const moved = draft.kind === 'pen' ? (draft.points?.length ?? 0) >= 2 : (draft.x1 !== draft.x2 || draft.y1 !== draft.y2);
      if (moved) setElements((es) => [...es, draft]);
    }
    start.current = null;
    setDraft(null);
  };

  const openBoard = (b: Whiteboard) => { setBoard(b); setTitle(b.title); setElements(b.doc.elements); setDraft(null); };
  const newBoard = () => { setBoard(null); setTitle(''); setElements([]); setDraft(null); };
  const save = () => {
    ops.save.mutate({ id: board?.id ?? null, title: title.trim(), doc: { elements } }, { onSuccess: (b) => setBoard(b) });
  };
  const archive = () => {
    if (!board) return;
    ops.archive.mutate(board.id, { onSuccess: () => newBoard() });
  };
  const toggle = (on: boolean) => {
    if (!settings.data || reason.trim().length < 3) return;
    setEnabled.mutate({ enabled: on, reason: reason.trim(), version: settings.data.version }, { onSuccess: () => setReason('') });
  };

  const tools: { k: Tool; icon: React.ReactNode; label: string }[] = [
    { k: 'pen', icon: <Pen size={14} />, label: t('wb.tool_pen') },
    { k: 'line', icon: <Slash size={14} />, label: t('wb.tool_line') },
    { k: 'arrow', icon: <MoveUpRight size={14} />, label: t('wb.tool_arrow') },
    { k: 'rect', icon: <Square size={14} />, label: t('wb.tool_rect') },
    { k: 'ellipse', icon: <Circle size={14} />, label: t('wb.tool_ellipse') },
    { k: 'text', icon: <Type size={14} />, label: t('wb.tool_text') },
  ];
  return (
    <section className="space-y-4" data-testid="page-whiteboard">
      <div>
        <h2 className="text-lg font-bold">{t('wb.page_title')}</h2>
        <p className="text-mute">{t('wb.personal')}</p>
      </div>
      {!enabled && <p className="card border-warn p-3 text-sm" data-testid="wb-disabled">{t('wb.disabled')}</p>}
      {canEdit && settings.data && (
        <div className="card flex flex-wrap items-center gap-2 p-3 text-sm" data-testid="wb-admin">
          <b className="me-auto">{t('wb.admin_title')}</b>
          <input className="input w-64 py-1" value={reason} placeholder={t('wb.reason')} data-testid="wb-reason" onChange={(e) => setReason(e.target.value)} />
          {settings.data.enabled
            ? <button type="button" className="btn text-sm" disabled={reason.trim().length < 3 || setEnabled.isPending} data-testid="wb-disable" onClick={() => toggle(false)}>{t('wb.disable')}</button>
            : <button type="button" className="btn text-sm" disabled={reason.trim().length < 3 || setEnabled.isPending} data-testid="wb-enable" onClick={() => toggle(true)}>{t('wb.enable')}</button>}
          {setEnabled.isError && <span className="text-dangerText">{t('wb.switch_failed')}</span>}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
        <div className="card space-y-2 p-3" data-testid="wb-list">
          <button type="button" className="btn w-full text-sm" data-testid="wb-new" onClick={newBoard}><Plus size={14} />{t('wb.new')}</button>
          {list.isSuccess && !list.data.items.length && <p className="text-mute text-sm" data-testid="wb-empty">{t('wb.none')}</p>}
          {(list.data?.items ?? []).map((b) => (
            <button key={b.id} type="button" data-testid={`wb-item-${b.id}`}
              className={`block w-full truncate rounded px-2 py-1 text-start text-sm ${board?.id === b.id ? 'bg-accentSoft font-bold' : 'hover:bg-surface'}`}
              onClick={() => openBoard(b)}>{b.title}</button>
          ))}
        </div>
        <div className="card space-y-3 p-3">
          <div className="flex flex-wrap items-center gap-2">
            {tools.map((tl) => (
              <button key={tl.k} type="button" className={`btn text-sm ${tool === tl.k ? 'btn-accent' : ''}`} data-testid={`wb-tool-${tl.k}`} onClick={() => setTool(tl.k)}>{tl.icon}{tl.label}</button>
            ))}
            <span className="mx-1 h-5 w-px bg-line" />
            {COLORS.map((c) => (
              <button key={c} type="button" aria-label={c} data-testid={`wb-color-${c.slice(1)}`}
                className={`h-6 w-6 rounded-full border-2 ${color === c ? 'border-accentText' : 'border-line'}`} style={{ backgroundColor: c }} onClick={() => setColor(c)} />
            ))}
            <select className="input w-auto py-1" value={width} data-testid="wb-width" onChange={(e) => setWidth(Number(e.target.value))}>
              {[1, 2, 3, 5, 8, 12].map((w) => <option key={w} value={w}>{t('wb.width', { n: w })}</option>)}
            </select>
            {tool === 'text' && (
              <>
                <input className="input w-48 py-1" value={text} placeholder={t('wb.text_value')} data-testid="wb-text" onChange={(e) => setText(e.target.value)} />
                <select className="input w-auto py-1" value={textSize} data-testid="wb-text-size" onChange={(e) => setTextSize(Number(e.target.value))}>
                  {[14, 18, 24, 36, 48, 72].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </>
            )}
            <button type="button" className="btn text-sm" disabled={!elements.length} data-testid="wb-undo" onClick={() => setElements((es) => es.slice(0, -1))}><Undo2 size={14} />{t('wb.undo')}</button>
            <button type="button" className="btn text-sm" disabled={!elements.length} data-testid="wb-clear" onClick={() => setElements([])}><Trash2 size={14} />{t('wb.clear')}</button>
          </div>
          <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="block w-full cursor-crosshair rounded border border-line bg-white dark:bg-neutral-100" data-testid="wb-canvas"
            onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { start.current = null; setDraft(null); }}>
            {elements.map((e, i) => <Shape key={i} e={e} />)}
            {draft && <Shape e={draft} />}
          </svg>
          <div className="flex flex-wrap items-center gap-2">
            <input className="input w-72 py-1" value={title} maxLength={80} placeholder={t('wb.title_ph')} data-testid="wb-title" onChange={(e) => setTitle(e.target.value)} />
            <button type="button" className="btn btn-primary text-sm" disabled={!enabled || !title.trim() || ops.save.isPending} data-testid="wb-save" onClick={save}>{t('wb.save')}</button>
            {board && <button type="button" className="btn text-sm" disabled={ops.archive.isPending} data-testid="wb-archive" onClick={archive}><Archive size={14} />{t('wb.archive')}</button>}
            {ops.save.isSuccess && <span className="text-sm text-okText" data-testid="wb-saved">{t('wb.saved')}</span>}
            {ops.save.isError && <span className="text-sm text-dangerText" data-testid="wb-save-failed">{t('wb.save_failed')}</span>}
          </div>
        </div>
      </div>
    </section>
  );
}
