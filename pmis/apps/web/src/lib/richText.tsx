import type { ReactNode } from 'react';

/** Rich note text (N-084): a small markdown-like subset stored as plain text, shown without any HTML. **bold**, *italic*, "- " bullet lines, blank line = new paragraph. */
function inline(s: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g;
  let last = 0, i = 0, m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const tok = m[0];
    out.push(tok.startsWith('**') ? <strong key={`${key}-${i++}`}>{tok.slice(2, -2)}</strong> : <em key={`${key}-${i++}`}>{tok.slice(1, -1)}</em>);
    last = m.index + tok.length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

export function RichText({ value }: { value: string }) {
  const blocks = value.split(/\n{2,}/).filter((b) => b.trim());
  return (
    <div className="space-y-2 text-sm" data-testid="rich-text">
      {blocks.map((b, bi) => {
        const lines = b.split('\n');
        if (lines.every((l) => /^\s*-\s+/.test(l))) {
          return <ul key={bi} className="list-disc ps-5">{lines.map((l, li) => <li key={li}>{inline(l.replace(/^\s*-\s+/, ''), `${bi}-${li}`)}</li>)}</ul>;
        }
        return <p key={bi}>{lines.map((l, li) => <span key={li}>{li > 0 && <br />}{inline(l, `${bi}-${li}`)}</span>)}</p>;
      })}
    </div>
  );
}

/** Wrap the selection of a text with a marker (bold, italic) or prefix its lines with "- ". Returns the new text and the new selection. */
export function applyFormat(text: string, start: number, end: number, kind: 'bold' | 'italic' | 'bullet'): { text: string; start: number; end: number } {
  if (kind === 'bullet') {
    const ls = text.lastIndexOf('\n', start - 1) + 1;
    const block = text.slice(ls, end).split('\n').map((l) => (/^\s*-\s+/.test(l) ? l : `- ${l}`)).join('\n');
    return { text: text.slice(0, ls) + block + text.slice(end), start: ls, end: ls + block.length };
  }
  const mk = kind === 'bold' ? '**' : '*';
  const sel = text.slice(start, end);
  return { text: text.slice(0, start) + mk + sel + mk + text.slice(end), start: start + mk.length, end: end + mk.length };
}
