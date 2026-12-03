/** Item 28 of decision 13 (DAY1-49): dependency lines between the records of a register timeline (0.15.4641).
    A record is anchored at its approval date, else its creation date. A declared register link (D60,
    GET /registers/{key}/links) whose value names another record on the screen draws one connector from the
    record depended on to the dependent record. Pure: rows (in the timeline's row order) and the declared links in, segments out. */
import { dayOf } from './timeline';

export interface DepRow {
  id: string;
  entity_id?: string | null;
  data?: Record<string, unknown> | null;
  approved_at?: string | null;
  created_at?: string | null;
}

export interface DepSegment {
  field: string;
  /** Row id of the record depended on (the line starts here). */
  fromId: string;
  /** Row id of the dependent record (the line ends here). */
  toId: string;
  fromDay: number;
  toDay: number;
  /** Row indexes inside the visible model, for the overlay geometry. */
  fromRow: number;
  toRow: number;
  /** The record depended on is dated after the dependent one (an order worth a look). */
  backwards: boolean;
}

/** The timeline anchor of a record: the approval date when it has one, else the creation date. */
export function recordAnchorDay(r: { approved_at?: string | null; created_at?: string | null }): number | null {
  return dayOf((r.approved_at ?? r.created_at ?? '').slice(0, 10));
}

/**
 * The dependency segments between the visible rows. A link field may hold the version id or the entity id of its
 * target; both are matched. Self links, empty values, rows without an anchor and targets off the screen are skipped,
 * and a pair of records draws at most one line however many fields connect it.
 */
export function buildRecordDeps(rows: DepRow[], links: { field: string }[]): DepSegment[] {
  const index = new Map<string, number>();
  rows.forEach((r, i) => {
    index.set(r.id, i);
    if (r.entity_id) index.set(r.entity_id, i);
  });
  const anchors = rows.map(recordAnchorDay);
  const seen = new Set<string>();
  const out: DepSegment[] = [];
  rows.forEach((r, toRow) => {
    const toDay = anchors[toRow]!;
    if (toDay === null) return;
    const data = (r.data ?? {}) as Record<string, unknown>;
    for (const l of links) {
      const raw = data[l.field];
      if (typeof raw !== 'string' || !raw) continue;
      const fromRow = index.get(raw);
      if (fromRow === undefined || fromRow === toRow) continue;
      const fromDay = anchors[fromRow]!;
      if (fromDay === null) continue;
      const pair = `${fromRow}->${toRow}`;
      if (seen.has(pair)) continue;
      seen.add(pair);
      out.push({ field: l.field, fromId: rows[fromRow]!.id, toId: r.id, fromDay, toDay, fromRow, toRow, backwards: fromDay > toDay });
    }
  });
  return out.sort((a, b) => a.toRow - b.toRow || a.fromRow - b.fromRow || a.field.localeCompare(b.field));
}
