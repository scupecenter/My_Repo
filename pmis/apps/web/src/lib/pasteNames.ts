/**
 * DI-10 (migration 10212, #952): turn pasted text into a list of names for the data intake review queue.
 *
 * A paste from an email or a spreadsheet is rarely a clean list: it carries bullets, mail headers, greetings and
 * signatures, notes after a name, and names separated by commas, semicolons or tabs. This parser pulls the names
 * out and reports what it dropped, so the person sees the result before anything is staged.
 *
 * Rules (R5-32, R5-33):
 * - Lines are split on newlines, semicolons, tabs and pipes. A comma splits a line only for the site, contractor,
 *   stakeholder and risk kinds: a person pasted as "Last, First" must stay one name (the comma trap).
 * - A line that is only a greeting, a signature or a mail header is dropped (English and Arabic lists, P5-7 adds
 *   the Arabic register headers). A trailing " - note" / "(note)" suffix is stripped only when the tail is a note
 *   word, so a real part of a name in parentheses is kept.
 * - Names are de-duplicated on a normalised form (Arabic letter forms, tashkeel, case and punctuation removed);
 *   the first spelling typed is the one kept.
 * - The list is capped at maxNames (the setting imports.paste_names_max, default 500). Names past the cap are
 *   counted in overCap and the caller shows the over-limit message; nothing past the cap is staged.
 */

export type PasteKind = 'site' | 'contractor' | 'user' | 'stakeholder' | 'risk';

export interface PasteResult {
  /** The names kept, in the order pasted, at most maxNames of them. */
  names: string[];
  /** Segments dropped because they were empty, a header, a greeting, a signature, or a duplicate. */
  skipped: number;
  /** Names found past the cap, dropped. */
  overCap: number;
  /** True when names were dropped by the cap. */
  capped: boolean;
}

/** Kinds whose pasted lines may be split on commas. Person names are never split on commas. */
const COMMA_KINDS: PasteKind[] = ['site', 'contractor', 'stakeholder', 'risk'];

const NOTE_WORDS = ['note', 'notes', 'remark', 'remarks', 'ملاحظة', 'ملاحظات', 'ملاحظه'];

const STOP_LINES = [
  // English greetings and signatures.
  'hi', 'hello', 'dear', 'regards', 'best regards', 'kind regards', 'warm regards', 'thanks', 'thank you',
  'sincerely', 'cheers', 'best wishes', 'best', 'yours faithfully', 'yours sincerely',
  // English mail headers (matched without the trailing colon too).
  'from', 'to', 'cc', 'bcc', 'subject', 'date', 'sent',
  // Arabic greetings and signatures.
  'السلام عليكم', 'مرحبا', 'مرحبًا', 'اهلا', 'أهلاً', 'أهلا', 'تحياتي', 'مع تحياتي', 'مع خالص التحيات',
  'شكرا', 'شكرًا', 'وتفضلوا بقبول', 'فائق الاحترام', 'مع فائق الاحترام', 'مع الشكر', 'تحية طيبة',
  // Arabic mail headers.
  'من', 'إلى', 'الى', 'الموضوع', 'التاريخ', 'نسخة إلى', 'نسخة الى',
  // Arabic register headers (P5-7: pastes from the stakeholder and risk registers).
  'المخاطر', 'أصحاب المصلحة', 'اصحاب المصلحة', 'المسؤول', 'الحالة', 'المشروع', 'الاسم',
];

const HEADER_RE = /^(from|to|cc|bcc|subject|date|sent|من|إلى|الى|الموضوع|التاريخ|نسخة إلى|نسخة الى)\s*:/i;

/** Normalise for comparison only: the name shown to the person keeps its original spelling. */
export function normalizePasteName(name: string): string {
  return name
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripBullet(line: string): string {
  // Bullets and list markers only: a capital initial ("A. Smith") is a name, not a marker.
  return line.replace(/^\s*(?:[•·\-*>]|\d{1,4}[.)]|[a-z][.)])\s+/, '').trim();
}

function stripNoteSuffix(segment: string): string {
  const paren = segment.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
  if (paren && NOTE_WORDS.includes(normalizePasteName(paren[2]))) return paren[1].trim();
  const dash = segment.match(/^(.*?)\s+[-–—]\s+([^-–—]+)$/);
  if (dash && NOTE_WORDS.includes(normalizePasteName(dash[2]))) return dash[1].trim();
  return segment;
}

function isStopLine(segment: string): boolean {
  const norm = normalizePasteName(segment.replace(/:$/, ''));
  if (STOP_LINES.some((s) => normalizePasteName(s) === norm)) return true;
  if (HEADER_RE.test(segment.trim())) return true;
  // A greeting or signature followed by more words ("Hi team,") is still a greeting.
  const beforeComma = segment.split(',')[0].trim();
  if (STOP_LINES.some((s) => normalizePasteName(s) === normalizePasteName(beforeComma))) return true;
  return STOP_LINES.some((s) => norm.startsWith(`${normalizePasteName(s)} `));
}

export function parsePastedNames(text: string, kind: PasteKind, maxNames = 500): PasteResult {
  const names: string[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  let found = 0;
  const splitComma = COMMA_KINDS.includes(kind);
  for (const rawLine of text.split(/\r?\n/)) {
    let line = stripBullet(rawLine);
    if (!line || line === '>') { if (line) skipped += 1; continue; }
    if (line.startsWith('>')) line = line.replace(/^>\s*/, '');
    if (!line) { skipped += 1; continue; }
    const parts = line.split(/[;\t|]+/).flatMap((p) => (splitComma ? p.split(',') : [p]));
    for (let part of parts) {
      part = stripNoteSuffix(part.trim());
      if (!part) continue; // Empty after a separator (a trailing comma): nothing was dropped.
      if (/^\d+$/.test(part)) { skipped += 1; continue; }
      if (isStopLine(part)) { skipped += 1; continue; }
      const key = normalizePasteName(part);
      if (!key) { skipped += 1; continue; }
      if (seen.has(key)) { skipped += 1; continue; }
      seen.add(key);
      found += 1;
      if (names.length < maxNames) names.push(part);
    }
  }
  return { names, skipped, overCap: Math.max(0, found - names.length), capped: found > names.length };
}
