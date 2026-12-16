import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

/**
 * A small, safe Markdown subset for the Knowledge Base (N-135): headings (#, ##, ###), paragraphs, bullet and numbered lists, **bold**, *italic*,
 * `code` and [text](link). A link may be an app path (/sites) or an https:// address; anything else is shown as plain text. The text is turned into
 * React elements: no raw HTML is ever inserted, so a page cannot carry a script.
 */
const INLINE_TOKENS = [/\*\*[^*]+\*\*/y, /\*[^*\s][^*]*\*/y, /`[^`]+`/y, /\[[^\]]+\]\([^)\s]+\)/y];
/** Split inline Markdown into plain text and **bold** / *italic* / `code` / [text](link) tokens, scanning left to right. */
function tokenizeInline(text: string): string[] {
  const parts: string[] = [];
  let plain = '';
  for (let i = 0; i < text.length;) {
    let token: string | null = null;
    for (const re of INLINE_TOKENS) {
      re.lastIndex = i;
      const m = re.exec(text);
      if (m) { token = m[0]; break; }
    }
    if (token) {
      if (plain) { parts.push(plain); plain = ''; }
      parts.push(token);
      i += token.length;
    } else {
      plain += text[i];
      i += 1;
    }
  }
  if (plain) parts.push(plain);
  return parts;
}
const LINK = /^\[([^\]]+)\]\(([^)\s]+)\)$/;

export const safeHref = (h: string): 'app' | 'web' | null => (/^\/(?!\/)[A-Za-z0-9/_?=&#%.-]*$/.test(h) ? 'app' : /^https:\/\/[^\s<>"']+$/.test(h) ? 'web' : null);

function inline(text: string, key: string): ReactNode[] {
  return tokenizeInline(text).map((part, i) => {
    const k = `${key}-${i}`;
    if (!part) return null;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={k}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) return <code key={k} className="rounded bg-hover px-1 text-sm">{part.slice(1, -1)}</code>;
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return <em key={k}>{part.slice(1, -1)}</em>;
    const m = LINK.exec(part);
    if (m) {
      const kind = safeHref(m[2]!);
      if (kind === 'app') return <Link key={k} to={m[2]!} className="text-accentText underline">{m[1]}</Link>;
      if (kind === 'web') return <a key={k} href={m[2]} target="_blank" rel="noopener noreferrer" className="text-accentText underline">{m[1]}</a>;
      return <Fragment key={k}>{m[1]}</Fragment>;
    }
    return <Fragment key={k}>{part}</Fragment>;
  });
}

export type Block = { t: 'h'; level: 1 | 2 | 3; text: string } | { t: 'p'; text: string } | { t: 'ul' | 'ol'; items: string[] };

export function parseBlocks(src: string): Block[] {
  const out: Block[] = [];
  let para: string[] = [];
  let list: { t: 'ul' | 'ol'; items: string[] } | null = null;
  const flush = () => {
    if (para.length) out.push({ t: 'p', text: para.join(' ') });
    if (list) out.push(list);
    para = []; list = null;
  };
  for (const raw of src.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    const h = /^(#{1,3})[ \t]+(\S.*)$/.exec(line);
    const li = /^[ \t]*(?:([-*])|(\d+)[.)])[ \t]+(\S.*)$/.exec(line);
    if (!line.trim()) flush();
    else if (h) { flush(); out.push({ t: 'h', level: h[1]!.length as 1 | 2 | 3, text: h[2]! }); }
    else if (li) {
      const kind = li[1] ? 'ul' : 'ol';
      if (para.length) { out.push({ t: 'p', text: para.join(' ') }); para = []; }
      if (list && list.t !== kind) { out.push(list); list = null; }
      list ??= { t: kind, items: [] };
      list.items.push(li[3]!);
    } else { if (list) { out.push(list); list = null; } para.push(line.trim()); }
  }
  flush();
  return out;
}

export function Markdown({ source, testid }: { source: string; testid?: string }) {
  return (
    <div className="space-y-3 break-words leading-relaxed" data-testid={testid}>
      {parseBlocks(source).map((b, i) => {
        const k = `b${i}`;
        if (b.t === 'h') return b.level === 1 ? <h2 key={k} className="text-xl font-bold">{inline(b.text, k)}</h2> : b.level === 2 ? <h3 key={k} className="text-lg font-bold">{inline(b.text, k)}</h3> : <h4 key={k} className="font-bold">{inline(b.text, k)}</h4>;
        if (b.t === 'p') return <p key={k}>{inline(b.text, k)}</p>;
        const L = b.t;
        return <L key={k} className={`ms-5 space-y-1 ${L === 'ul' ? 'list-disc' : 'list-decimal'}`}>{b.items.map((x, j) => <li key={j}>{inline(x, `${k}-${j}`)}</li>)}</L>;
      })}
    </div>
  );
}
