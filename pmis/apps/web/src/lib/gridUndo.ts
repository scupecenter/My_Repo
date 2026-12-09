/**
 * F18.5: undo/redo of the last grid edits of the session (the Site Master grid). Session-only: nothing is stored, a
 * reload starts empty. One entry is one edit, or one whole paste / fill-down (its cells share a batch id). An entry
 * carries the saves that take it back (undo) and the saves that apply it again (redo); at most `MAX` entries are kept.
 */
export interface GridUndoEntry<S> {
  /** The saves that restore the values the cells held before the edit. */
  undo: S[];
  /** The saves that apply the edit again. */
  redo: S[];
}

const MAX = 50;

export class GridUndoStack<S> {
  private undoStack: GridUndoEntry<S>[] = [];
  private redoStack: GridUndoEntry<S>[] = [];

  /** Remembers one edit. A new edit clears the redo side, as everywhere. */
  record(entry: GridUndoEntry<S>): void {
    if (entry.undo.length === 0) return;
    this.undoStack.push(entry);
    if (this.undoStack.length > MAX) this.undoStack.shift();
    this.redoStack = [];
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** The saves of the next undo, or null when there is nothing to undo. The entry moves to the redo side. */
  nextUndo(): S[] | null {
    const e = this.undoStack.pop();
    if (!e) return null;
    this.redoStack.push(e);
    return e.undo;
  }

  /** The saves of the next redo, or null when there is nothing to redo. The entry moves back to the undo side. */
  nextRedo(): S[] | null {
    const e = this.redoStack.pop();
    if (!e) return null;
    this.undoStack.push(e);
    return e.redo;
  }

  /** A failed undo puts its entry back, so a retry (or a later success) does not lose it. */
  restoreUndo(saves: S[]): void {
    const e = this.redoStack.pop();
    if (e) this.undoStack.push(e);
    void saves;
  }

  /** A failed redo puts its entry back. */
  restoreRedo(saves: S[]): void {
    const e = this.undoStack.pop();
    if (e) this.redoStack.push(e);
    void saves;
  }
}

/** Groups the cells of one paste or fill-down (they share `batch`) into one undo entry; single edits stand alone. */
export class BatchCollector<K> {
  private pending = new Map<string, K[]>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly flush: (batch: string | undefined, keys: K[]) => void, private readonly ms = 150) {}

  add(batch: string | undefined, key: K): void {
    if (!batch) {
      this.flush(undefined, [key]);
      return;
    }
    const list = this.pending.get(batch) ?? [];
    list.push(key);
    this.pending.set(batch, list);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flushAll(), this.ms);
  }

  flushAll(): void {
    for (const [batch, keys] of this.pending) this.flush(batch, keys);
    this.pending.clear();
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
