import { EyeOff, GitBranch, LayoutDashboard, Pencil, Plus, StickyNote } from 'lucide-react';
import { useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAddNote, useCreateWhiteboard, useHideNote, useHideWhiteboard, useRenameWhiteboard, useUpdateNote, useWhiteboard, useWhiteboards, useWhiteboardSettings } from '@/api/whiteboard';
import type { WhiteboardNote } from '@/api/types';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { Tip } from '@/components/Tip';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

const COLORS = ['yellow', 'green', 'blue', 'pink', 'grey'] as const;
const FILL: Record<string, string> = { yellow: 'bg-yellow-100 text-black border-yellow-400', green: 'bg-green-100 text-black border-green-400', blue: 'bg-blue-100 text-black border-blue-400', pink: 'bg-pink-100 text-black border-pink-400', grey: 'bg-gray-200 text-black border-gray-400' };
const W = 160, H = 80, STEP = 10, MAX = 5000;
const clamp = (v: number) => Math.max(0, Math.min(MAX, Math.round(v)));

/**
 * Whiteboards (N-096, C-107; migration 8043, contract 0.15.8043): a canvas of sticky notes for rollout planning sessions. A note is dragged with the pointer or moved with the arrow
 * keys (10 units, Shift for 50), can branch from another note (a mind map), has a colour and is hidden, never deleted. Everyone signed in reads; whoever may edit documents changes.
 * Internal only: nothing is shared by link. A System Admin switches it in Settings > Screens > Whiteboard.
 */
export function Whiteboards() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const { id } = useParams();
  const cfg = useWhiteboardSettings();
  const list = useWhiteboards();
  const create = useCreateWhiteboard();
  const [title, setTitle] = useState('');
  const canWrite = !!cfg.data?.can_write && cfg.data.enabled;
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  return (
    <div className="space-y-3 p-4" data-testid="page-whiteboards">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="flex items-center gap-2 text-lg font-bold"><LayoutDashboard size={18} aria-hidden />{t('wb.title')}</h1>
        {id && <Link className="btn ms-auto" to="/library/whiteboards" data-testid="wb-back">{t('wb.all')}</Link>}
      </header>
      {cfg.data && !cfg.data.enabled && <p className="card p-2 text-sm text-mute" data-testid="wb-off">{t('wb.off')}</p>}
      {!id && (
        <div className="space-y-3">
          {canWrite && (
            <form className="card flex flex-wrap items-end gap-2 p-3" data-testid="wb-new-form" onSubmit={(e) => { e.preventDefault(); if (title.trim()) create.mutate(title.trim(), { onSuccess: (b) => { setTitle(''); nav(`/library/whiteboards/${(b as { id: string }).id}`); } }); }}>
              <label className="text-sm"><span className="font-semibold">{t('wb.f_title')}</span>
                <input className="input mt-1 w-72" data-testid="wb-new-title" maxLength={120} value={title} dir="auto" onChange={(e) => setTitle(e.target.value)} /></label>
              <button type="submit" className="btn btn-accent" data-testid="wb-new" disabled={!title.trim() || create.isPending}><Plus size={14} aria-hidden />{t('wb.new')}</button>
              {create.isError && <p role="alert" className="w-full text-sm text-lateInk" data-testid="wb-new-error">{errText(create.error, t)}</p>}
            </form>
          )}
          <QueryFallback queries={[list]} testid="wb-list-loading" />
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="wb-list">
            {(list.data ?? []).map((b) => (
              <li key={b.id} className="card p-3">
                <Link className="font-semibold underline" to={`/library/whiteboards/${b.id}`} data-testid={`wb-item-${b.id}`}>{b.title}</Link>
                <p className="text-xs text-mute">{t('wb.card', { n: b.note_count, when: fmtDateTime(b.updated_at, lang) })}</p>
              </li>
            ))}
            {list.isSuccess && !list.data.length && <li className="text-sm text-mute" data-testid="wb-empty">{t('wb.empty')}</li>}
          </ul>
        </div>
      )}
      {id && <Board id={id} canWrite={canWrite} onHidden={() => { toast(t('wb.hidden')); nav('/library/whiteboards'); }} />}
    </div>
  );
}

function Board({ id, canWrite, onHidden }: { id: string; canWrite: boolean; onHidden: () => void }) {
  const { t } = useTranslation();
  const q = useWhiteboard(id);
  const add = useAddNote(), upd = useUpdateNote(), hideNote = useHideNote(), hideBoard = useHideWhiteboard(), rename = useRenameWhiteboard();
  const [sel, setSel] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [color, setColor] = useState<WhiteboardNote['color']>('yellow');
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const start = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const [name, setName] = useState<string | null>(null);
  const board = q.data;
  const notes = board?.notes ?? [];
  const selected = notes.find((n) => n.id === sel) ?? null;
  const pos = (n: WhiteboardNote) => (drag && drag.id === n.id ? drag : n);
  const err = add.error ?? upd.error ?? hideNote.error ?? rename.error ?? hideBoard.error;
  const save = (n: WhiteboardNote, patch: Partial<WhiteboardNote>) => upd.mutate({ id: n.id, version: n.version, body: patch.body ?? n.body, color: patch.color ?? n.color, x: patch.x ?? n.x, y: patch.y ?? n.y, parent_id: patch.parent_id === undefined ? n.parent_id : patch.parent_id });
  const down = (e: PointerEvent<HTMLElement>, n: WhiteboardNote) => {
    setSel(n.id); setText(''); setColor(n.color);
    if (!canWrite) return;
    start.current = { px: e.clientX, py: e.clientY, x: n.x, y: n.y };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLElement>, n: WhiteboardNote) => { const s = start.current; if (s) setDrag({ id: n.id, x: clamp(s.x + e.clientX - s.px), y: clamp(s.y + e.clientY - s.py) }); };
  const up = (n: WhiteboardNote) => { const d = drag; start.current = null; setDrag(null); if (d && (d.x !== n.x || d.y !== n.y)) save(n, { x: d.x, y: d.y }); };
  const key = (e: KeyboardEvent<HTMLElement>, n: WhiteboardNote) => {
    const k = e.shiftKey ? STEP * 5 : STEP;
    const d: Record<string, [number, number]> = { ArrowLeft: [-k, 0], ArrowRight: [k, 0], ArrowUp: [0, -k], ArrowDown: [0, k] };
    if (!canWrite || !d[e.key]) return;
    e.preventDefault();
    save(n, { x: clamp(n.x + d[e.key]![0]), y: clamp(n.y + d[e.key]![1]) });
  };
  const addNote = (branch: boolean) => {
    if (!board || !text.trim()) return;
    const from = branch ? selected : null;
    const x = from ? clamp(from.x + W + 40) : clamp(40 + (notes.length % 8) * 30), y = from ? clamp(from.y + (notes.filter((n) => n.parent_id === from.id).length) * (H + 20)) : clamp(40 + (notes.length % 8) * 30);
    add.mutate({ board_id: board.id, body: text.trim(), color, x, y, parent_id: from?.id ?? null }, { onSuccess: (n) => { setText(''); setSel((n as WhiteboardNote).id); } });
  };
  if (!board) return <QueryFallback queries={[q]} testid="wb-board-loading" />;
  const byId = new Map(notes.map((n) => [n.id, n]));
  const w = Math.max(1200, ...notes.map((n) => n.x + W + 80)), h = Math.max(700, ...notes.map((n) => n.y + H + 80));
  return (
    <section className="space-y-3" data-testid="wb-board">
      <div className="flex flex-wrap items-center gap-2">
        {name === null
          ? <h2 className="text-base font-bold" data-testid="wb-board-title" dir="auto">{board.title}</h2>
          : <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); rename.mutate({ id: board.id, title: name, version: board.version }, { onSuccess: () => setName(null) }); }}>
              <input className="input" aria-label={t('wb.f_title')} data-testid="wb-rename-input" value={name} maxLength={120} dir="auto" onChange={(e) => setName(e.target.value)} />
              <button className="btn btn-accent" data-testid="wb-rename-save" disabled={!name.trim() || name.trim() === board.title}>{t('common.save')}</button>
              <button type="button" className="btn" onClick={() => setName(null)}>{t('common.cancel')}</button>
            </form>}
        {canWrite && name === null && (
          <span className="ms-auto flex items-center gap-1">
            <Tip text={t('wb.rename')}><button className="btn px-2" aria-label={t('wb.rename')} data-testid="wb-rename" onClick={() => setName(board.title)}><Pencil size={14} aria-hidden /></button></Tip>
            <Tip text={t('wb.hide_board_tip')}><button className="btn px-2" aria-label={t('wb.hide_board_tip')} data-testid="wb-hide-board" disabled={hideBoard.isPending}
              onClick={() => { if (window.confirm(t('wb.hide_board_confirm'))) hideBoard.mutate(board.id, { onSuccess: onHidden }); }}><EyeOff size={14} aria-hidden /></button></Tip>
          </span>
        )}
      </div>
      {canWrite && (
        <form className="card flex flex-wrap items-end gap-2 p-2" data-testid="wb-add-form" onSubmit={(e) => { e.preventDefault(); addNote(false); }}>
          <label className="text-sm"><span className="font-semibold">{t('wb.f_note')}</span>
            <input className="input mt-1 w-72" data-testid="wb-note-text" maxLength={300} value={text} dir="auto" onChange={(e) => setText(e.target.value)} /></label>
          <label className="text-sm"><span className="font-semibold">{t('wb.f_color')}</span>
            <select className="input mt-1" data-testid="wb-note-color" value={color} onChange={(e) => setColor(e.target.value as WhiteboardNote['color'])}>
              {COLORS.map((c) => <option key={c} value={c}>{t(`wb.color_${c}`)}</option>)}</select></label>
          <button type="submit" className="btn btn-accent" data-testid="wb-add" disabled={!text.trim() || add.isPending}><StickyNote size={14} aria-hidden />{t('wb.add')}</button>
          <Tip text={selected ? t('wb.branch_tip') : t('wb.branch_pick')}>
            <button type="button" className="btn" data-testid="wb-branch" disabled={!selected || !text.trim() || add.isPending} onClick={() => addNote(true)}><GitBranch size={14} aria-hidden />{t('wb.branch')}</button></Tip>
        </form>
      )}
      {err && <p role="alert" className="text-sm text-lateInk" data-testid="wb-error">{errText(err, t)}</p>}
      <div className="card overflow-auto" style={{ maxHeight: '70vh' }} data-testid="wb-canvas-scroll">
        <div className="relative" dir="ltr" style={{ width: w, height: h }} data-testid="wb-canvas" role="group" aria-label={t('wb.canvas')}>
          <svg className="pointer-events-none absolute inset-0" width={w} height={h} aria-hidden>
            {notes.flatMap((n) => { const p = n.parent_id ? byId.get(n.parent_id) : null; if (!p) return []; const a = pos(p), b = pos(n);
              return [<line key={n.id} data-testid={`wb-link-${n.id}`} x1={a.x + W / 2} y1={a.y + H / 2} x2={b.x + W / 2} y2={b.y + H / 2} stroke="currentColor" strokeOpacity={0.5} strokeWidth={2} />]; })}
          </svg>
          {notes.map((n) => {
            const p = pos(n);
            return (
              <div key={n.id} role="button" tabIndex={0} data-testid={`wb-note-${n.id}`} data-x={p.x} data-y={p.y} aria-pressed={sel === n.id} aria-label={`${n.body}. ${t('wb.note_hint')}`}
                className={`absolute overflow-hidden rounded border-2 p-2 text-sm shadow ${FILL[n.color] ?? FILL.yellow} ${sel === n.id ? 'ring-2 ring-offset-1' : ''} ${canWrite ? 'cursor-move touch-none' : ''}`}
                style={{ left: p.x, top: p.y, width: W, height: H }} dir="auto"
                onPointerDown={(e) => down(e, n)} onPointerMove={(e) => move(e, n)} onPointerUp={() => up(n)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel(n.id); } else key(e, n); }}>
                {n.body}
              </div>
            );
          })}
        </div>
      </div>
      {!notes.length && <p className="text-sm text-mute" data-testid="wb-board-empty">{t('wb.board_empty')}</p>}
      {selected && canWrite && (
        <div className="card flex flex-wrap items-center gap-2 p-2 text-sm" data-testid="wb-selected">
          <span className="font-semibold" dir="auto">{selected.body}</span>
          <label className="flex items-center gap-1">{t('wb.f_color')}
            <select className="input py-1" data-testid="wb-sel-color" value={selected.color} onChange={(e) => save(selected, { color: e.target.value as WhiteboardNote['color'] })}>
              {COLORS.map((c) => <option key={c} value={c}>{t(`wb.color_${c}`)}</option>)}</select></label>
          <label className="flex items-center gap-1">{t('wb.f_edit')}
            <input className="input py-1" data-testid="wb-sel-text" key={`${selected.id}-${selected.version}`} defaultValue={selected.body} maxLength={300} dir="auto"
              onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== selected.body) save(selected, { body: v }); }} /></label>
          {selected.parent_id && <button className="btn" data-testid="wb-sel-detach" onClick={() => save(selected, { parent_id: null })}>{t('wb.detach')}</button>}
          <Tip text={t('wb.hide_note_tip')}><button className="btn px-2" aria-label={t('wb.hide_note_tip')} data-testid="wb-sel-hide" disabled={hideNote.isPending}
            onClick={() => hideNote.mutate(selected.id, { onSuccess: () => setSel(null) })}><EyeOff size={14} aria-hidden /></button></Tip>
        </div>
      )}
    </section>
  );
}
