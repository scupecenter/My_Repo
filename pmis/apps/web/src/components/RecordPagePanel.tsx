import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRecordPage, useSaveRecordPage } from '@/api/okr';
import type { RegisterRecord } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

type Block = Record<string, unknown> & { type: string };
const TYPES = ['heading', 'paragraph', 'checklist', 'image', 'embed', 'divider'] as const;
const str = (b: Block, k: string) => (typeof b[k] === 'string' ? (b[k] as string) : '');
const items = (b: Block) => (Array.isArray(b.items) ? (b.items as { text?: string; done?: boolean }[]) : []);

/** I-7 (0.15.5004): the record's own free-form page (blocks), beside the fields. Saved as a whole page with a reason. */
export function RecordPagePanel({ record, registerKey }: { record: RegisterRecord; registerKey: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const entity = record.entity_id;
  const q = useRecordPage(registerKey, entity);
  const save = useSaveRecordPage(registerKey, entity ?? '');
  const [draft, setDraft] = useState<Block[] | null>(null);
  const [open, setOpen] = useState(false);
  if (!entity || !q.data) return null;
  const cur = draft ?? (q.data.blocks as Block[]);
  const edit = (i: number, p: Partial<Block>) => setDraft(cur.map((b, j) => (j === i ? { ...b, ...p } : b)));
  const add = (type: string) => setDraft([...cur, type === 'checklist' ? { type, items: [{ text: '', done: false }] } : { type }]);
  const bad = cur.some((b) => (b.type === 'image' || b.type === 'embed') && !/^https?:\/\//i.test(str(b, 'url')));
  return (
    <section className="rounded-md bg-card2 p-3 text-sm" data-testid="record-page" aria-label={t('recordPage.title')}>
      <h3 className="mb-1 font-semibold">{t('recordPage.title')} <span className="mono text-xs text-mute">v{q.data.version}</span></h3>
      {cur.length === 0 && !draft && <p className="text-mute" data-testid="record-page-empty">{t('recordPage.empty')}</p>}
      <ul className="space-y-2">
        {cur.map((b, i) => (
          <li key={i} className="flex items-start gap-2" data-testid={`rp-block-${i}`} data-type={b.type}>
            <span className="chip">{t(`recordPage.type_${b.type}`)}</span>
            <div className="flex-1 space-y-1">
              {(b.type === 'heading' || b.type === 'paragraph') && <textarea className="input min-h-10" data-testid={`rp-text-${i}`} value={str(b, 'text')} maxLength={5000} onChange={(e) => edit(i, { text: e.target.value })} />}
              {(b.type === 'image' || b.type === 'embed') && <input className="input mono" data-testid={`rp-url-${i}`} value={str(b, 'url')} placeholder="https://" onChange={(e) => edit(i, { url: e.target.value })} />}
              {b.type === 'checklist' && items(b).map((it, n) => (
                <label key={n} className="flex items-center gap-2">
                  <input type="checkbox" checked={!!it.done} onChange={(e) => edit(i, { items: items(b).map((x, m) => (m === n ? { ...x, done: e.target.checked } : x)) })} />
                  <input className="input" value={it.text ?? ''} maxLength={500} onChange={(e) => edit(i, { items: items(b).map((x, m) => (m === n ? { ...x, text: e.target.value } : x)) })} />
                </label>
              ))}
              {b.type === 'checklist' && <button type="button" className="btn btn-ghost" onClick={() => edit(i, { items: [...items(b), { text: '', done: false }] })}>{t('recordPage.add_item')}</button>}
              {b.type === 'divider' && <hr />}
            </div>
            <button type="button" className="btn btn-ghost" aria-label={t('recordPage.remove')} data-testid={`rp-remove-${i}`} onClick={() => setDraft(cur.filter((_, j) => j !== i))}><X size={14} /></button>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <select className="input w-auto" data-testid="rp-add-type" value="" onChange={(e) => { if (e.target.value) add(e.target.value); }}>
          <option value="">{t('recordPage.add')}</option>
          {TYPES.map((x) => <option key={x} value={x}>{t(`recordPage.type_${x}`)}</option>)}
        </select>
        <Plus size={14} aria-hidden />
        <button className="btn btn-accent" data-testid="rp-save" disabled={!draft || bad || cur.length > 200} onClick={() => setOpen(true)}>{t('common.save')}</button>
        {draft && <button className="btn btn-ghost" data-testid="rp-discard" onClick={() => setDraft(null)}>{t('recordPage.discard')}</button>}
      </div>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="rp-dialog" title={t('recordPage.title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ blocks: cur, reason }, { onSuccess: () => { toast(t('recordPage.saved')); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
