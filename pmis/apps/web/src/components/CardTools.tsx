import { FileDown, FileSpreadsheet, StickyNote } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCardNoteOps, useMyCardNotes } from '@/api/dashboardWidgets';
import { legacyNotes, NOTE_MAX } from '@/lib/cardNotes';
import { cardToCsv, saveText } from '@/lib/dashPrint';

const CARD = 'section[data-testid^="dash-"], div.card[data-testid^="dash-"], section.card[data-testid]';
const PRINT_ATTR = 'data-print-card';

/** Prints one card alone (the browser's Print dialog has Save as PDF), with the card's note under it when there is one. */
export function printCard(card: HTMLElement, note: string | null, filterText?: string): void {
  let extra: HTMLElement | null = null;
  let head: HTMLElement | null = null;
  if (filterText) {
    head = document.createElement('p');
    head.setAttribute('data-print-filter', '1');
    head.textContent = filterText;
    card.prepend(head);
  }
  if (note) {
    extra = document.createElement('p');
    extra.setAttribute('data-print-note', '1');
    extra.textContent = note;
    card.appendChild(extra);
  }
  card.setAttribute(PRINT_ATTR, '1');
  document.documentElement.setAttribute('data-printing-card', '1');
  const done = () => {
    card.removeAttribute(PRINT_ATTR);
    document.documentElement.removeAttribute('data-printing-card');
    extra?.remove();
    head?.remove();
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  window.print();
}

/**
 * Per-card tools of the Dashboard (N-088): hover or focus a card and two small buttons appear on the card's top edge (half outside, so they never cover a button inside the card), a note (kept on the server, per user)
 * and a one-card PDF. One host serves every card of the page, found by their test id, so a new card gets the tools without code.
 */
export function CardToolsHost({ userId, filterText, csv = false }: { userId: string; /** DB-P15: the filter, written above a printed card */ filterText?: string; /** DB-P15: offer the one-card CSV */ csv?: boolean }) {
  const { t } = useTranslation();
  const [card, setCard] = useState<HTMLElement | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const bar = useRef<HTMLDivElement>(null);
  const leave = useRef<number | undefined>(undefined);
  const id = card?.getAttribute('data-testid') ?? '';
  const notes = useMyCardNotes();
  const ops = useCardNoteOps();
  const moved = useRef(false);

  // UX-13 phase 1: move this browser's old notes to the server once per page load (idempotent: a server note is never overwritten).
  useEffect(() => {
    if (!notes.isSuccess || moved.current) return;
    moved.current = true;
    const old = legacyNotes(userId);
    if (Object.keys(old).length) ops.importNotes.mutate(old);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes.isSuccess, userId]);

  useEffect(() => {
    const over = (e: Event) => {
      const el = e.target as HTMLElement | null;
      if (!el || bar.current?.contains(el)) { window.clearTimeout(leave.current); return; }
      const c = el.closest<HTMLElement>(CARD);
      if (!c || !c.closest('[data-testid="page-dashboard"]')) return;
      window.clearTimeout(leave.current);
      setCard((cur) => { if (cur !== c) setEditing(false); return c; });
      setRect(c.getBoundingClientRect());
    };
    const out = () => { leave.current = window.setTimeout(() => { setCard(null); setEditing(false); }, 600); };
    document.addEventListener('pointerover', over);
    document.addEventListener('focusin', over);
    document.addEventListener('pointerleave', out);
    return () => { document.removeEventListener('pointerover', over); document.removeEventListener('focusin', over); document.removeEventListener('pointerleave', out); window.clearTimeout(leave.current); };
  }, []);

  if (!card || !rect || !id) return null;
  const note = notes.data?.[id] ?? null;
  const save = () => { ops.save.mutate({ card: id, text: text.trim().slice(0, NOTE_MAX) }); setEditing(false); };
  return (
    <div ref={bar} className="fixed z-30 print:hidden" style={{ top: Math.max(rect.top - 20, 4), insetInlineEnd: Math.max(window.innerWidth - rect.right, 0) + 4 }} data-testid="card-tools" data-card={id}>
      <div className="flex gap-1">
        <button type="button" className="btn min-h-8 min-w-8 bg-card px-1 shadow" data-testid="card-note-btn" aria-pressed={editing} title={t('dash.card_tools.note')} aria-label={t('dash.card_tools.note')}
          onClick={() => { setText(note?.text ?? ''); setEditing((v) => !v); }}>
          <StickyNote size={14} className={note ? 'text-accentText' : undefined} />
        </button>
        <button type="button" className="btn min-h-8 min-w-8 bg-card px-1 shadow" data-testid="card-pdf-btn" title={t('dash.card_tools.pdf')} aria-label={t('dash.card_tools.pdf')} onClick={() => printCard(card, note?.text ?? null, filterText)}>
          <FileDown size={14} />
        </button>
        {csv && card.querySelector('table') && (
          <button type="button" className="btn min-h-8 min-w-8 bg-card px-1 shadow" data-testid="card-csv-btn" title={t('dash.card_tools.csv')} aria-label={t('dash.card_tools.csv')}
            onClick={() => { const text = cardToCsv(card); if (text) saveText(`${id}.csv`, text); }}>
            <FileSpreadsheet size={14} />
          </button>
        )}
      </div>
      {editing && (
        <div className="card mt-1 w-64 space-y-1 p-2 shadow" data-testid="card-note-panel">
          <label className="block text-xs font-semibold">{t('dash.card_tools.note')}
            <textarea className="input mt-1 w-full font-normal" rows={3} maxLength={NOTE_MAX} data-testid="card-note-text" value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <p className="text-xs text-mute">{t('dash.card_tools.note_hint', { max: NOTE_MAX })}</p>
          <div className="flex gap-1">
            <button type="button" className="btn btn-accent px-2 py-1 text-xs" data-testid="card-note-save" onClick={save}>{t('common.save')}</button>
            <button type="button" className="btn px-2 py-1 text-xs" onClick={() => setEditing(false)}>{t('common.cancel')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
