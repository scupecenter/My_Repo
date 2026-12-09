/**
 * Output forms of a generated Library document (documents-grids proposal 2e): the stored copy is HTML; PDF is printed from it by the server PDF engine, Word is
 * the same page in the Word page wrapper (opens in Word, no library), and Excel carries the tables of the page, one sheet each. Every scan is a single pass
 * (no backtracking pattern), so a hostile template cannot make it slow.
 */
export const OUTPUT_FORMATS = ['html', 'pdf', 'word', 'xlsx'] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

export const OUTPUT_TYPE: Record<OutputFormat, string> = {
  html: 'text/html; charset=utf-8',
  pdf: 'application/pdf',
  word: 'application/msword',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** The file name with the extension of the form: `PAC-0001.html` becomes `PAC-0001.pdf`. */
export function renamed(name: string, format: OutputFormat): string {
  const ext = format === 'word' ? 'doc' : format;
  const dot = name.lastIndexOf('.');
  const base = dot > 0 && name.length - dot <= 6 ? name.slice(0, dot) : name;
  return `${base}.${ext}`;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

/** Text of a fragment: tags dropped, entities decoded, white space folded. */
export function plainText(fragment: string): string {
  let out = '';
  let i = 0;
  while (i < fragment.length) {
    const c = fragment[i] as string;
    if (c === '<') {
      const end = fragment.indexOf('>', i + 1);
      if (end < 0) break;
      const tag = fragment.slice(i + 1, end).trim().toLowerCase();
      if (tag.startsWith('br') || tag.startsWith('/p') || tag.startsWith('/div')) out += ' ';
      i = end + 1;
    } else if (c === '&') {
      const end = fragment.indexOf(';', i + 1);
      const name = end > 0 && end - i <= 8 ? fragment.slice(i + 1, end) : '';
      if (name && ENTITIES[name] !== undefined) {
        out += ENTITIES[name];
        i = end + 1;
      } else {
        out += c;
        i++;
      }
    } else {
      out += c;
      i++;
    }
  }
  return out.split(/\s+/).filter(Boolean).join(' ');
}

export interface HtmlTable { rows: string[][] }

/** The tables of a page (a table inside a table is read as part of its outer cell text). */
export function htmlTables(html: string): HtmlTable[] {
  const lower = html.toLowerCase();
  const out: HtmlTable[] = [];
  let at = 0;
  for (;;) {
    const start = lower.indexOf('<table', at);
    if (start < 0) break;
    const end = lower.indexOf('</table>', start);
    if (end < 0) break;
    const rows: string[][] = [];
    let r = start;
    for (;;) {
      const rs = tagAt(lower, '<tr', r);
      if (rs < 0 || rs >= end) break;
      const re = Math.min(lower.indexOf('</tr>', rs) < 0 ? end : lower.indexOf('</tr>', rs), end);
      const cells: string[] = [];
      let c = rs;
      for (;;) {
        const t = nextCell(lower, c, re);
        if (t < 0) break;
        const open = lower.indexOf('>', t);
        if (open < 0 || open >= re) break;
        const close = nextClose(lower, open, re);
        cells.push(plainText(html.slice(open + 1, close)));
        c = close;
      }
      if (cells.length) rows.push(cells);
      r = re;
    }
    if (rows.length) out.push({ rows });
    at = end + 8;
  }
  return out;
}

/** The next `<name` that is the whole tag name (not `<thead` for `th`). */
function tagAt(lower: string, name: string, from: number): number {
  let i = lower.indexOf(name, from);
  while (i >= 0) {
    const n = lower[i + name.length];
    if (n === '>' || n === ' ' || n === '\n' || n === '\t' || n === '/' || n === '\r') return i;
    i = lower.indexOf(name, i + 1);
  }
  return -1;
}

function nextCell(lower: string, from: number, limit: number): number {
  const td = tagAt(lower, '<td', from);
  const th = tagAt(lower, '<th', from);
  const hit = td < 0 ? th : th < 0 ? td : Math.min(td, th);
  return hit >= 0 && hit < limit ? hit : -1;
}

function nextClose(lower: string, from: number, limit: number): number {
  const td = lower.indexOf('</td>', from);
  const th = lower.indexOf('</th>', from);
  const hit = td < 0 ? th : th < 0 ? td : Math.min(td, th);
  return hit >= 0 && hit < limit ? hit : limit;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The page in the Word wrapper: Word opens it as a document, with the page size A4 and the text direction of the page kept. */
export function wordPage(html: string, title: string): string {
  const body = html.toLowerCase().includes('<html') ? html : `<html><head><meta charset="utf-8"></head><body>${html}</body></html>`;
  const head = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">`;
  const meta = `<meta charset="utf-8"><title>${esc(title)}</title><!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View></w:WordDocument></xml><![endif]--><style>@page{size:21cm 29.7cm;margin:2cm}</style>`;
  const i = body.toLowerCase().indexOf('<html');
  const gt = body.indexOf('>', i);
  const rest = body.slice(gt + 1);
  const h = rest.toLowerCase().indexOf('<head>');
  return h >= 0 ? `${head}${rest.slice(0, h + 6)}${meta}${rest.slice(h + 6)}` : `${head}<head>${meta}</head>${rest}`;
}
