/**
 * CON-1 (FT-10): @-mentions in Connect > Chat. A plain-text convention -
 * "@Display Name" inside the body - with no schema, table, key or permission change.
 * The server stores and returns the body as it always has; the web app suggests
 * names while typing and draws a chip around a known name when reading.
 */

export type MentionTarget = { id: string; display_name: string; employee_id?: string | null };

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Distinct targets, first occurrence wins, empty names dropped. The same person can arrive once as a contact and once as a thread participant with a different id, so the employee ID keys the dedupe when present. */
export const dedupeTargets = (targets: MentionTarget[]): MentionTarget[] => {
  const seen = new Set<string>();
  return targets.filter((t) => {
    if (!t.display_name) return false;
    const keys = [t.id, ...(t.employee_id ? [`emp:${t.employee_id}`] : [])];
    if (keys.some((k) => seen.has(k))) return false;
    keys.forEach((k) => seen.add(k));
    return true;
  });
};

/** The @-query being typed at the caret: an "@" at the start of the text or right after whitespace, then up to 40 characters without a newline or a second "@". */
export function mentionQuery(value: string, caret: number): { start: number; query: string } | null {
  const at = Math.max(0, Math.min(caret, value.length));
  const m = /(^|\s)@([^\n@]{0,40})$/.exec(value.slice(0, at));
  if (!m) return null;
  const query = m[2]!;
  return { start: at - query.length - 1, query };
}

/** Case-insensitive substring match of the query against the targets, longest name first so a full name beats its own prefix. */
export function matchMentions(targets: MentionTarget[], query: string, limit = 8): MentionTarget[] {
  const q = query.trim().toLowerCase();
  return dedupeTargets(targets)
    .filter((t) => !q || t.display_name.toLowerCase().includes(q))
    .sort((a, b) => b.display_name.length - a.display_name.length || a.display_name.localeCompare(b.display_name))
    .slice(0, limit);
}

/** Replace the active @-query with "@Name " and return the new value and caret position. */
export function applyMention(value: string, caret: number, name: string): { value: string; caret: number } | null {
  const q = mentionQuery(value, caret);
  if (!q) return null;
  const next = `${value.slice(0, q.start)}@${name} ${value.slice(caret)}`;
  return { value: next, caret: q.start + name.length + 2 };
}

export type BodySegment = { text: string; target?: MentionTarget };

/**
 * Split a body into plain text and @-mention segments. A mention is "@Display Name" of a known
 * target at the start of the body or after whitespace, followed by whitespace, punctuation or the end.
 * Longest names first, so "Ali A" never swallows "Ali A B". Unknown names stay plain text.
 */
export function splitMentions(body: string, targets: MentionTarget[]): BodySegment[] {
  const byName = new Map<string, MentionTarget>();
  for (const t of dedupeTargets(targets)) if (!byName.has(t.display_name)) byName.set(t.display_name, t);
  const names = [...byName.keys()].sort((a, b) => b.length - a.length);
  if (!body || names.length === 0) return [{ text: body }];
  const re = new RegExp(`(^|\\s)@(${names.map(escapeRe).join('|')})(?=$|[\\s.,!?;:])`, 'g');
  const segs: BodySegment[] = [];
  let last = 0;
  for (let m = re.exec(body); m; m = re.exec(body)) {
    const at = m.index + m[1]!.length;
    if (at > last) segs.push({ text: body.slice(last, at) });
    const name = m[2]!;
    segs.push({ text: `@${name}`, target: byName.get(name) });
    last = at + name.length + 1;
  }
  if (last < body.length) segs.push({ text: body.slice(last) });
  return segs;
}
