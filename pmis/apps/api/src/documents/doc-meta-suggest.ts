/**
 * REG-PROP-7 (contract 0.15.4094): a suggestion of the document number and date from the indexed or OCR text of a document file.
 * A suggestion only: nothing is stored, nothing is filled; the record form offers the values for its `scan` and date columns and a
 * person confirms or types over them. The reading is conservative and bilingual (English and Arabic labels, Arabic-Indic digits),
 * because the OCR of an Arabic scan is noisy: a labelled match wins, an unlabelled guess ranks lower, and more than one candidate is
 * returned so the person picks. Pure: no database, no file reads.
 */

export type DocMetaCandidate = { value: string; score: number; source: 'labelled' | 'guessed' };
export type DocMetaSuggestion = { number: DocMetaCandidate[]; date: DocMetaCandidate[] };

const AR_DIGITS: Record<string, string> = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };
/** Arabic-Indic and Eastern Arabic-Indic digits to ASCII, so every pattern below is plain ASCII. */
export const normalizeDigits = (s: string): string => s.replace(/[٠-٩۰-۹]/g, (d) => AR_DIGITS[d] ?? d);

// Labels a document number is printed next to. Arabic and English; the separators tolerate OCR noise (colons, dashes, dots, spaces).
const NUMBER_LABEL = /(?:رقم\s*(?:المستند|الوثيقة|المرجع)?|رقم|مرجع|document\s*(?:no|number|ref)|doc(?:ument)?[\s._-]*(?:no|number|ref)|ref(?:erence)?[\s._-]*no|no)\s*[:.\-–]?\s*/iu;
// A document number: letters, digits and the usual separators; at least one digit and 3-30 chars (shorter is a list bullet, longer is a sentence).
const NUMBER_TOKEN = /(?=[A-Za-z0-9\-/_]*[0-9])[A-Za-z0-9][A-Za-z0-9\-/_]{2,29}/;

const DATE_LABEL = /(?:تاريخ|التاريخ|date|dated)\s*[:.\-–]?\s*/iu;

const MONTHS: Record<string, number> = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12, jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  'يناير': 1, 'فبراير': 2, 'مارس': 3, 'أبريل': 4, 'ابريل': 4, 'مايو': 5, 'يونيو': 6, 'يوليو': 7, 'أغسطس': 8, 'اغسطس': 8, 'سبتمبر': 9, 'أكتوبر': 10, 'اكتوبر': 10, 'نوفمبر': 11, 'ديسمبر': 12 };

const iso = (y: number, m: number, d: number): string | null => {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

/** Every numeric or month-name date of the text, in reading order, as ISO yyyy-mm-dd. Ambiguous day/month reads as day first (the local convention). */
function datesOf(text: string): { value: string; index: number; length: number }[] {
  const out: { value: string; index: number; length: number }[] = [];
  const seen = new Set<string>();
  const push = (value: string | null, index: number, length: number) => {
    if (value && !seen.has(value)) { seen.add(value); out.push({ value, index, length }); }
  };
  const t = normalizeDigits(text);
  // ISO and year-first: 2024-03-15, 2024/03/15
  for (const m of t.matchAll(/(?<!\d)((?:19|20)\d{2})[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])(?!\d)/g)) push(iso(+m[1]!, +m[2]!, +m[3]!), m.index ?? 0, m[0].length);
  // day-first numeric: 15/03/2024, 15-3-24, 15.03.2024 (a two-digit year reads as 20xx)
  for (const m of t.matchAll(/(?<![\d/-])(0?[1-9]|[12]\d|3[01])[-/.](0?[1-9]|1[0-2])[-/.]((?:19|20)\d{2}|\d{2})(?![\d/-])/g)) {
    let y = +m[3]!; if (y < 100) y += 2000;
    push(iso(y, +m[2]!, +m[1]!), m.index ?? 0, m[0].length);
  }
  // month-name: 15 March 2024, March 15 2024, ١٥ مارس ٢٠٢٤
  const names = Object.keys(MONTHS).join('|');
  for (const m of t.matchAll(new RegExp(`(?<!\\p{L})(0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?\\s+(${names})\\s*,?\\s*((?:19|20)\\d{2})(?!\\p{L})`, 'giu'))) push(iso(+m[3]!, MONTHS[m[2]!.toLowerCase()] ?? 0, +m[1]!), m.index ?? 0, m[0].length);
  for (const m of t.matchAll(new RegExp(`(?<!\\p{L})(${names})\\s+(0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?\\s*,?\\s*((?:19|20)\\d{2})(?!\\p{L})`, 'giu'))) push(iso(+m[3]!, MONTHS[m[1]!.toLowerCase()] ?? 0, +m[2]!), m.index ?? 0, m[0].length);
  return out;
}

/** Suggests the document number and date of one document's text. The first candidate of each list is the offer. */
export function suggestDocMeta(rawText: string): DocMetaSuggestion {
  const text = normalizeDigits(rawText.replace(/\s+/g, ' ')).slice(0, 200000);
  const numbers: DocMetaCandidate[] = [];
  const seenN = new Set<string>();

  // labelled number
  const lm = text.match(new RegExp(`${NUMBER_LABEL.source}(${NUMBER_TOKEN.source})`, 'iu'));
  if (lm) {
    const v = lm[1]!.replace(/[\-/_]+$/, '');
    if (!/^\d+$/.test(v) || v.length >= 4) { seenN.add(v); numbers.push({ value: v, score: 0.95, source: 'labelled' }); }
  }
  // guessed: a compact code with letters and digits, or a dashed/slashed code (PO-1234, B7/DN/05), scored below any labelled hit
  for (const m of text.matchAll(/(?<![\w/.-])(?=[A-Za-z0-9\-/_]*[0-9])(?=[A-Za-z0-9\-/_]*[A-Za-z])[A-Za-z]{1,6}[\-/_][A-Za-z0-9]{2,}(?:[\-/][A-Za-z0-9]{1,}){0,2}(?![\w/.-])/g)) {
    const v = m[0];
    if (seenN.has(v)) continue;
    seenN.add(v);
    numbers.push({ value: v, score: 0.6, source: 'guessed' });
    if (numbers.length >= 4) break;
  }

  const dates: DocMetaCandidate[] = [];
  const all = datesOf(text);
  if (all.length > 0) {
    // labelled date wins: the first date inside 60 chars after a date label
    const dl = DATE_LABEL.exec(text);
    let first: { value: string; index: number; length: number } | undefined;
    if (dl) {
      const after = dl.index + dl[0].length;
      first = all.find((d) => d.index >= after && d.index - after <= 60);
    }
    const used = new Set<string>();
    if (first) { dates.push({ value: first.value, score: 0.9, source: 'labelled' }); used.add(first.value); }
    for (const d of all.sort((a, b) => a.index - b.index)) {
      if (dates.length >= 3) break;
      if (used.has(d.value)) continue;
      used.add(d.value);
      dates.push({ value: d.value, score: 0.55, source: 'guessed' });
    }
  }
  return { number: numbers.slice(0, 3), date: dates.slice(0, 3) };
}
