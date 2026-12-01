import { useState, type ClipboardEvent, type KeyboardEvent as RKeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { errText } from '@/components/FormDialog';
import { usePasteMaxCells } from '@/api/pasteLimit';
import { applicable, parseClipboard, planFillDown, planPaste, type PasteEdit, type PasteItem } from '@/lib/tablePaste';

/**
 * R3-4: paste a range from a spreadsheet into a StandardTable, and fill down (Ctrl+D) from the row above. A column opts in with `paste`: its editor for a row
 * (or null when that row's cell cannot be edited) and `save`, the screen's own way of changing that cell (its rights, locks and rules stay with the screen).
 * A paste of one value into a control behaves as before; only a copied range (more than one cell) is taken over and shown in a preview before anything is written.
 */
export interface StdPaste {
  edit: PasteEdit | null;
  /** a cell that takes several values (a multi-select): reads the pasted text (values split by comma or semicolon) into the stored value, or says it is not in the list */
  check?: (raw: string) => { ok: true; value: string } | { ok: false };
  save: (value: string | number | boolean) => void | Promise<unknown>;
}
interface Col<T> { id: string; label: string; text: (r: T) => string; paste?: (r: T) => StdPaste }
interface Preview { items: PasteItem[]; kind: 'paste' | 'fill'; saving: boolean; done: number; error: string | null }

export function useStandardPaste<T>({ testid, rows, cols, rowId, rowLabel }: { testid: string; rows: T[]; cols: Col<T>[]; rowId: (r: T) => string; rowLabel: (r: T) => string }) {
  const { t } = useTranslation();
  const max = usePasteMaxCells();
  const [preview, setPreview] = useState<Preview | null>(null);
  const enabled = cols.some((c) => c.paste);
  const cellAt = (r: number, c: number) => {
    const row = rows[r]!, col = cols[c]!;
    return { edit: col.paste?.(row).edit ?? null, row: rowLabel(row), col: col.label };
  };
  /** where a control sits: the row and the visible column of the cell around it */
  const locate = (target: EventTarget): { r: number; c: number } | null => {
    const el = target as HTMLElement | null;
    const cell = el?.closest?.('[data-col]') as HTMLElement | null;
    const row = cell?.closest?.('[data-rowid]') as HTMLElement | null;
    if (!cell || !row) return null;
    const r = rows.findIndex((x) => rowId(x) === row.getAttribute('data-rowid'));
    const c = cols.findIndex((x) => x.id === cell.getAttribute('data-col'));
    return r < 0 || c < 0 ? null : { r, c };
  };
  /** the cells with their own `check` (multi-select) are read by it instead of the single-value rules */
  const refine = (items: PasteItem[]): PasteItem[] => items.map((it) => {
    const chk = cols[it.c]?.paste?.(rows[it.r]!).check;
    if (!chk || !cellAt(it.r, it.c).edit) return it;
    const r = chk(it.raw);
    return r.ok ? { ...it, ok: true, error: undefined, value: r.value, same: r.value === it.before } : { ...it, ok: false, error: 'bad_list' };
  });
  const onPaste = (e: ClipboardEvent) => {
    if (!enabled) return;
    const at = locate(e.target); if (!at) return;
    const grid = parseClipboard(e.clipboardData.getData('text/plain'));
    if (grid.length === 0 || (grid.length === 1 && grid[0]!.length <= 1)) return; // one value: the control takes it as usual
    e.preventDefault();
    setPreview({ items: refine(planPaste(grid, at, rows.length, cols.length, cellAt)), kind: 'paste', saving: false, done: 0, error: null });
  };
  const onKeyDown = (e: RKeyboardEvent) => {
    if (!enabled || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'd') return;
    const at = locate(e.target); if (!at || at.r < 1 || !cols[at.c]?.paste) return;
    e.preventDefault();
    const range = { a: { r: at.r - 1, c: at.c }, b: { r: at.r, c: at.c } };
    setPreview({ items: refine(planFillDown(range, (r, c) => cols[c]!.text(rows[r]!), rows.length, cols.length, cellAt)), kind: 'fill', saving: false, done: 0, error: null });
  };
  const confirm = async () => {
    if (!preview || preview.saving) return;
    const todo = applicable(preview.items).slice(0, max);
    setPreview({ ...preview, saving: true, done: 0, error: null });
    let done = 0;
    for (const it of todo) {
      try { await cols[it.c]!.paste!(rows[it.r]!).save(it.value as string | number | boolean); done += 1; setPreview((p) => (p ? { ...p, done } : p)); }
      catch (err) { setPreview((p) => (p ? { ...p, saving: false, done, error: `${it.row} / ${it.col}: ${errText(err, t)}` } : p)); return; }
    }
    setPreview(null);
  };
  let dialog: ReactNode = null;
  if (preview) {
    const ok = applicable(preview.items), bad = preview.items.filter((x) => !x.ok), over = ok.length > max;
    dialog = (
      <div role="dialog" aria-modal="true" aria-label={t('tablePaste.title')} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" data-testid={`${testid}-paste-preview`}>
        <div className="card max-h-[80vh] w-[36rem] max-w-[95vw] overflow-auto p-4">
          <h2 className="mb-2 font-semibold">{t(preview.kind === 'fill' ? 'tablePaste.title_fill' : 'tablePaste.title')}</h2>
          <p className="mb-2 text-sm" data-testid={`${testid}-paste-summary`}>{t('tablePaste.summary', { ok: ok.length, bad: bad.length, same: preview.items.filter((x) => x.same).length })}</p>
          {over && <p role="alert" className="mb-2 text-sm text-red-600" data-testid={`${testid}-paste-over`}>{t('tablePaste.too_many', { max })}</p>}
          <table className="mb-2 w-full text-xs"><tbody>
            {preview.items.filter((x) => !x.same).slice(0, 200).map((x) => (
              <tr key={`${x.r}:${x.c}`} data-testid={`${testid}-paste-item-${x.r}-${cols[x.c]?.id}`} data-ok={x.ok}>
                <td className="pe-2 mono">{x.row}</td><td className="pe-2">{x.col}</td><td className="pe-2 text-mute">{x.before || '-'}</td><td className="pe-2">{x.raw}</td>
                <td className={x.ok ? 'text-green-700' : 'text-red-600'}>{x.ok ? t('tablePaste.ok') : t(`tablePaste.err_${x.error}`)}</td>
              </tr>
            ))}
          </tbody></table>
          {preview.error && <p role="alert" className="mb-2 text-sm text-red-600" data-testid={`${testid}-paste-error`}>{preview.error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" disabled={preview.saving} data-testid={`${testid}-paste-cancel`} onClick={() => setPreview(null)}>{t('common.cancel')}</button>
            <button type="button" className="btn btn-primary" disabled={preview.saving || !ok.length || over} data-testid={`${testid}-paste-apply`} onClick={() => void confirm()}>{preview.saving ? t('tablePaste.saving', { done: preview.done, total: ok.length }) : t('tablePaste.apply', { n: ok.length })}</button>
          </div>
        </div>
      </div>
    );
  }
  return { onPaste, onKeyDown, dialog };
}
