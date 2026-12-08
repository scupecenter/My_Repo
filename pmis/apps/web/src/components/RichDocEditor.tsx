import { ArrowDown, ArrowUp, ListChecks, ListOrdered, List as ListIcon, Plus, Quote, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Select } from '@/components/Select';

/**
 * The one rich-doc editor of the wiki (FT-08) and the collaborative docs (FT-09): plain JSON blocks, no new dependency.
 * A block is a heading, a paragraph, a quote, a bulleted or numbered list, or a checklist. The same block shape is what the
 * API stores (body) and what the read-only view renders, so a page written in the wiki reads the same in a doc.
 */
export type DocBlock =
  | { type: 'h1' | 'h2' | 'p' | 'quote'; text: string }
  | { type: 'ul' | 'ol'; items: string[] }
  | { type: 'check'; items: string[]; done: boolean[] };

export const EMPTY_BLOCKS: DocBlock[] = [{ type: 'p', text: '' }];

/** Plain text of the blocks, for search (body_text) and for "convert text into a task". */
export function blocksToText(blocks: DocBlock[]): string {
  return blocks
    .map((b) => ('items' in b ? b.items.join('\n') : b.text))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The blocks as the API accepts them: at most 200 blocks, text trimmed, empty trailing blocks dropped. */
export function cleanBlocks(blocks: DocBlock[]): DocBlock[] {
  const out = blocks
    .map((b) => {
      if ('items' in b) {
        const items = b.items.map((s) => s.trim()).filter((s) => s.length > 0);
        return b.type === 'check' ? { ...b, items, done: b.done.slice(0, items.length) } : { ...b, items };
      }
      return { ...b, text: b.text.trim() };
    })
    .filter((b) => ('items' in b ? b.items.length > 0 : b.text.length > 0));
  return out.slice(0, 200);
}

const LIST_TYPES = ['ul', 'ol', 'check'] as const;

export function DocBlocksView({ blocks }: { blocks: DocBlock[] }) {
  return (
    <div className="space-y-2 text-sm leading-relaxed" data-testid="doc-blocks">
      {blocks.map((b, i) => {
        if (b.type === 'h1') return <h2 key={i} className="text-lg font-bold">{b.text}</h2>;
        if (b.type === 'h2') return <h3 key={i} className="text-base font-bold">{b.text}</h3>;
        if (b.type === 'quote') return <blockquote key={i} className="border-s-2 border-line ps-3 text-mute">{b.text}</blockquote>;
        if (b.type === 'ul') return <ul key={i} className="list-disc ps-5">{b.items.map((s, j) => <li key={j}>{s}</li>)}</ul>;
        if (b.type === 'ol') return <ol key={i} className="list-decimal ps-5">{b.items.map((s, j) => <li key={j}>{s}</li>)}</ol>;
        if (b.type === 'check') {
          return (
            <ul key={i} className="space-y-1">
              {b.items.map((s, j) => (
                <li key={j} className="flex items-start gap-2">
                  <input type="checkbox" checked={b.done[j] ?? false} readOnly aria-label={s} />
                  <span className={b.done[j] ? 'text-mute line-through' : ''}>{s}</span>
                </li>
              ))}
            </ul>
          );
        }
        return 'text' in b ? <p key={i}>{b.text}</p> : null;
      })}
    </div>
  );
}

type BlockType = DocBlock['type'];

const NEW_BLOCK: Record<BlockType, DocBlock> = {
  h1: { type: 'h1', text: '' },
  h2: { type: 'h2', text: '' },
  p: { type: 'p', text: '' },
  quote: { type: 'quote', text: '' },
  ul: { type: 'ul', items: [''] },
  ol: { type: 'ol', items: [''] },
  check: { type: 'check', items: [''], done: [false] },
};

/**
 * The editor: one textarea per text block, one input per list item, a type switch per block, and move/delete controls.
 * Text is plain (no inline formatting): headings, quotes and lists carry the structure, which is all a procedure or a
 * meeting note needs, and it keeps the stored JSON trivially searchable and exportable to PDF.
 */
export function RichDocEditor({ value, onChange, testid = 'doc-editor' }: { value: DocBlock[]; onChange: (b: DocBlock[]) => void; testid?: string }) {
  const { t } = useTranslation();
  const blocks = value.length > 0 ? value : EMPTY_BLOCKS;
  const set = (i: number, b: DocBlock) => onChange(blocks.map((x, j) => (j === i ? b : x)));
  const add = (type: BlockType) => onChange([...blocks, NEW_BLOCK[type]]);
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= blocks.length) return;
    const next = [...blocks];
    [next[i], next[j]] = [next[j]!, next[i]!];
    onChange(next);
  };
  const remove = (i: number) => onChange(blocks.filter((_, j) => j !== i));
  const changeType = (i: number, type: BlockType) => {
    const b = blocks[i]!;
    if (LIST_TYPES.includes(type as (typeof LIST_TYPES)[number])) {
      const items = 'items' in b ? b.items : [b.text];
      set(i, type === 'check' ? { type: 'check', items: items.length > 0 ? items : [''], done: items.map(() => false) } : { type: type as 'ul' | 'ol', items: items.length > 0 ? items : [''] });
    } else {
      set(i, { type: type as 'h1' | 'h2' | 'p' | 'quote', text: 'items' in b ? b.items.join(' ') : b.text });
    }
  };
  return (
    <div className="space-y-3" data-testid={testid}>
      {blocks.map((b, i) => (
        <div key={i} className="rounded border border-line bg-card2 p-2" data-testid={`${testid}-block-${i}`}>
          <div className="mb-1 flex flex-wrap items-center gap-1">
            <Select aria-label={t('docs.block_type')} value={b.type} onChange={(e) => changeType(i, e.target.value as BlockType)} className="input w-auto py-1 text-xs">
              <option value="p">{t('docs.type_p')}</option>
              <option value="h1">{t('docs.type_h1')}</option>
              <option value="h2">{t('docs.type_h2')}</option>
              <option value="quote">{t('docs.type_quote')}</option>
              <option value="ul">{t('docs.type_ul')}</option>
              <option value="ol">{t('docs.type_ol')}</option>
              <option value="check">{t('docs.type_check')}</option>
            </Select>
            <span className="ms-auto flex gap-1">
              <button type="button" className="btn px-2 py-1" aria-label={t('docs.move_up')} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={13} aria-hidden /></button>
              <button type="button" className="btn px-2 py-1" aria-label={t('docs.move_down')} disabled={i === blocks.length - 1} onClick={() => move(i, 1)}><ArrowDown size={13} aria-hidden /></button>
              <button type="button" className="btn px-2 py-1" aria-label={t('docs.delete_block')} disabled={blocks.length === 1} onClick={() => remove(i)}><Trash2 size={13} aria-hidden /></button>
            </span>
          </div>
          {'items' in b ? (
            <div className="space-y-1">
              {b.items.map((s, j) => (
                <div key={j} className="flex items-center gap-2">
                  {b.type === 'check' && (
                    <input type="checkbox" checked={b.done[j] ?? false} aria-label={t('docs.done')} onChange={(e) => set(i, { ...b, done: b.done.map((d, k) => (k === j ? e.target.checked : d)) })} />
                  )}
                  <input
                    className="input flex-1"
                    value={s}
                    aria-label={t('docs.item_n', { n: j + 1 })}
                    onChange={(e) => set(i, { ...b, items: b.items.map((x, k) => (k === j ? e.target.value : x)) })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const items = [...b.items];
                        items.splice(j + 1, 0, '');
                        set(i, b.type === 'check' ? { ...b, items, done: [...b.done.slice(0, j + 1), false, ...b.done.slice(j + 1)] } : { ...b, items });
                      }
                    }}
                  />
                  <button type="button" className="btn px-2 py-1" aria-label={t('docs.delete_item')} disabled={b.items.length === 1} onClick={() => set(i, b.type === 'check' ? { ...b, items: b.items.filter((_, k) => k !== j), done: b.done.filter((_, k) => k !== j) } : { ...b, items: b.items.filter((_, k) => k !== j) })}><Trash2 size={13} aria-hidden /></button>
                </div>
              ))}
              <button type="button" className="btn px-2 py-1 text-xs" onClick={() => set(i, b.type === 'check' ? { ...b, items: [...b.items, ''], done: [...b.done, false] } : { ...b, items: [...b.items, ''] })}><Plus size={13} aria-hidden /> {t('docs.add_item')}</button>
            </div>
          ) : (
            <textarea
              className="input w-full"
              rows={b.type === 'h1' || b.type === 'h2' ? 1 : 3}
              value={b.text}
              aria-label={t('docs.block_text')}
              onChange={(e) => set(i, { ...b, text: e.target.value })}
            />
          )}
        </div>
      ))}
      <div className="flex flex-wrap gap-1" data-testid={`${testid}-add`}>
        <button type="button" className="btn px-2 py-1 text-xs" onClick={() => add('p')}><Plus size={13} aria-hidden /> {t('docs.type_p')}</button>
        <button type="button" className="btn px-2 py-1 text-xs" onClick={() => add('h1')}>{t('docs.type_h1')}</button>
        <button type="button" className="btn px-2 py-1 text-xs" onClick={() => add('h2')}>{t('docs.type_h2')}</button>
        <button type="button" className="btn px-2 py-1 text-xs" onClick={() => add('quote')}><Quote size={13} aria-hidden /> {t('docs.type_quote')}</button>
        <button type="button" className="btn px-2 py-1 text-xs" onClick={() => add('ul')}><ListIcon size={13} aria-hidden /> {t('docs.type_ul')}</button>
        <button type="button" className="btn px-2 py-1 text-xs" onClick={() => add('ol')}><ListOrdered size={13} aria-hidden /> {t('docs.type_ol')}</button>
        <button type="button" className="btn px-2 py-1 text-xs" onClick={() => add('check')}><ListChecks size={13} aria-hidden /> {t('docs.type_check')}</button>
      </div>
    </div>
  );
}
