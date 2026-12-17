import { useEffect, useRef, useState } from 'react';
import { DateInput } from '@/components/DateInput';

/**
 * A table cell that is edited in place: click (or Enter on the focused cell) turns the value into an input; Enter or leaving the field saves, Esc cancels.
 * The cell only asks `onCommit` to save; the caller decides where it goes (the DRAFT version for the SLA rules, so nothing goes live before Publish).
 * Nothing is saved when the value did not change or when `disabled`. A failed save keeps the editor open and shows the message.
 */
export interface InlineCellProps {
  value: string | number | null | undefined;
  /** What to show when not editing (defaults to the value, or "-" when empty). */
  display?: React.ReactNode;
  kind?: 'number' | 'text' | 'date' | 'select';
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  disabled?: boolean;
  label: string;
  testid?: string;
  onCommit: (next: string) => Promise<unknown> | void;
  dir?: 'rtl' | 'ltr';
}

export function InlineCell({ value, display, kind = 'text', options, min, max, disabled, label, testid, onCommit, dir }: InlineCellProps) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement & HTMLSelectElement>(null);
  const box = useRef<HTMLSpanElement>(null);
  const cur = value === null || value === undefined ? '' : String(value);
  useEffect(() => { if (edit) ref.current?.focus(); }, [edit]);
  // After a save attempt the disabled input has dropped focus to <body>, so
  // refocus it and Escape still cancels; never steal focus from another
  // field the user moved to meanwhile, such as the reason input.
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && edit && !busy
      && (document.activeElement === null || document.activeElement === document.body)) ref.current?.focus();
    wasBusy.current = busy;
  }, [edit, busy]);

  const start = () => { if (disabled || busy) return; setV(cur); setErr(null); setEdit(true); };
  const cancel = () => { setEdit(false); setErr(null); };
  const commit = async (): Promise<boolean> => {
    if (busy) return false;
    if (v === cur) { cancel(); return true; }
    if (kind === 'number' && v !== '' && (Number.isNaN(Number(v)) || (min !== undefined && Number(v) < min) || (max !== undefined && Number(v) > max))) {
      setErr(`${min ?? ''}-${max ?? ''}`);
      return false;
    }
    setBusy(true);
    try { await onCommit(v); setEdit(false); setErr(null); return true; }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); return false; }
    finally { setBusy(false); }
  };
  // E10: after Enter the same column of the next row opens for editing (the cell's own click path, so rights and the save path are the same)
  const goDown = () => {
    const td = box.current?.closest('td'); const tr = td?.parentElement; if (!td || !tr) return;
    const i = [...tr.children].indexOf(td);
    const next = tr.nextElementSibling?.children[i]?.querySelector<HTMLButtonElement>('button[aria-label]');
    if (next) window.setTimeout(() => next.click(), 0);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); void commit().then((ok) => { if (ok) goDown(); }); }
    else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
  };

  if (!edit) {
    const shown = display ?? (cur === '' ? '-' : cur);
    if (disabled) return <span data-testid={testid}>{shown}</span>;
    return (
      <button type="button" className="w-full rounded px-1 text-start hover:bg-hover focus-visible:outline focus-visible:outline-2" title={label} aria-label={`${label}: ${cur === '' ? '-' : cur}`} data-testid={testid} onClick={start}>
        {shown}
      </button>
    );
  }
  return (
    <span className="block" ref={box}>
      {kind === 'select' ? (
        <select ref={ref} className="input w-full" aria-label={label} data-testid={testid ? `${testid}-input` : undefined} value={v} disabled={busy} onChange={(e) => setV(e.target.value)} onKeyDown={onKey} onBlur={() => void commit()}>
          {(options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ) : (
        kind === 'date'
          ? <DateInput autoFocus picker={false} className="input w-full" min={min} max={max} aria-label={label} data-testid={testid ? `${testid}-input` : undefined} value={v} disabled={busy} onChange={(e) => setV(e.target.value)} onKeyDown={onKey} onBlur={() => void commit()} />
          : <input ref={ref} className="input w-full" type={kind} min={min} max={max} dir={dir} aria-label={label} data-testid={testid ? `${testid}-input` : undefined} value={v} disabled={busy} onChange={(e) => setV(e.target.value)} onKeyDown={onKey} onBlur={() => void commit()} />
      )}
      {err && <span role="alert" className="mt-1 block text-xs text-lateInk" data-testid={testid ? `${testid}-err` : undefined}>{err}</span>}
    </span>
  );
}
