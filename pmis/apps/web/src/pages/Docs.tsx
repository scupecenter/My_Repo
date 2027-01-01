import { FileText, Link2, MessageSquare, Plus, Share2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { cleanBlocks, DocBlocksView, RichDocEditor, type DocBlock } from '@/components/RichDocEditor';
import {
  docPdfUrl, docShareUrl, useAddDocComment, useDoc, useDocPresencePing, useDocs, useDocShare, useDocTextToTask,
  useResolveDocComment, useSaveDoc,
} from '@/api/docs';

/**
 * Collaborative rich docs (FT-09): editable pages linked to a site, a task or a register record. The read view supports
 * selecting text and commenting on it or converting it into a task item; the editor shows who else is on the page
 * (presence + optimistic versions — a save on a stale version is refused). A shareable link opens the doc for any
 * signed-in account; only the doc's creator or a System Admin mints or revokes the link, and the token is shown
 * only to them. The page exports to PDF through the server PDF engine.
 */
export function Docs() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const { id } = useParams();
  const [search] = useSearchParams();
  const share = search.get('share') ?? undefined;
  const list = useDocs();
  const doc = useDoc(id ?? null, share);
  const save = useSaveDoc();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [siteId, setSiteId] = useState('');
  const [taskId, setTaskId] = useState('');
  const [registerKey, setRegisterKey] = useState('');
  const [recordId, setRecordId] = useState('');
  const [blocks, setBlocks] = useState<DocBlock[]>([{ type: 'p', text: '' }]);
  const [selection, setSelection] = useState('');
  const [commentBody, setCommentBody] = useState('');
  const [copied, setCopied] = useState(false);

  const page = doc.data?.page ?? null;
  const comments = doc.data?.comments ?? [];
  const editors = doc.data?.editors ?? [];
  const addComment = useAddDocComment(id ?? '');
  const resolveComment = useResolveDocComment(id ?? '');
  const textToTask = useDocTextToTask(id ?? '');
  const shareMut = useDocShare(id ?? '');
  const [mintedToken, setMintedToken] = useState<string | null>(null);
  useDocPresencePing(id ?? null, editing);
  // A different doc starts with a clean editor, selection, comment box and no minted link (state adjusted during render, not in an effect).
  const [seenId, setSeenId] = useState(id);
  if (seenId !== id) {
    setSeenId(id);
    setEditing(false);
    setSelection('');
    setCommentBody('');
    setMintedToken(null);
  }

  const startNew = () => {
    setEditing(true);
    setTitle('');
    setSiteId('');
    setTaskId('');
    setRegisterKey('');
    setRecordId('');
    setBlocks([{ type: 'p', text: '' }]);
    nav('/docs');
  };
  const startEdit = () => {
    if (!page) return;
    setEditing(true);
    setTitle(page.title);
    setSiteId(page.site_id ?? '');
    setTaskId(page.task_id ?? '');
    setRegisterKey(page.register_key ?? '');
    setRecordId(page.record_id ?? '');
    setBlocks(page.body.length > 0 ? page.body : [{ type: 'p', text: '' }]);
  };
  const submit = () => {
    const body = cleanBlocks(blocks);
    const input = { title: title.trim(), site_id: siteId.trim() || null, task_id: taskId.trim() || null, register_key: registerKey.trim() || null, record_id: recordId.trim() || null, body };
    if (id && page) save.mutate({ id, version: page.version, body: input }, { onSuccess: () => setEditing(false) });
    else save.mutate({ body: input }, { onSuccess: (r) => { setEditing(false); nav(`/docs/${r.id}`); } });
  };
  const onSelect = () => {
    const sel = window.getSelection()?.toString().trim() ?? '';
    if (sel.length > 0 && sel.length <= 500) setSelection(sel);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]" data-testid="docs-page">
      <UnsavedGuard scope="pages" dirty={editing} label={t('collabDocs.title')} />
      <section className="card space-y-2 p-3">
        <div className="flex items-center gap-2">
          <h1 className="flex flex-1 items-center gap-2 text-lg font-bold"><FileText size={18} aria-hidden /> {t('collabDocs.title')}</h1>
          <button type="button" className="btn px-2 py-1" data-testid="docs-new" onClick={startNew}><Plus size={14} aria-hidden /> {t('collabDocs.new')}</button>
        </div>
        {list.isError && <p className="text-sm text-lateInk">{t('common.error')}</p>}
        <ul className="space-y-0.5 text-sm">
          {(list.data?.items ?? []).map((d) => (
            <li key={d.id}>
              <button type="button" onClick={() => nav(`/docs/${d.id}`)} data-testid={`docs-row-${d.id}`}
                className={`flex w-full items-center gap-1 rounded px-2 py-1 text-start hover:bg-card2 ${id === d.id ? 'bg-accentSoft font-semibold' : ''}`}>
                <span className="min-w-0 flex-1 truncate">{d.title}</span>
                {d.comments > 0 && <span className="chip bg-card2" title={t('collabDocs.comments')}><MessageSquare size={11} aria-hidden /> {d.comments}</span>}
                {d.editors > 0 && <span className="h-2 w-2 rounded-full bg-doneInk" title={t('collabDocs.editing_now')} aria-hidden />}
              </button>
            </li>
          ))}
          {list.data?.items.length === 0 && !list.isPending && <li className="text-mute">{t('collabDocs.empty')}</li>}
        </ul>
      </section>
      <section className="card space-y-3 p-4">
        {editing ? (
          <div className="space-y-3">
            <label className="block text-sm">{t('collabDocs.doc_title')}
              <input className="input mt-1 w-full" value={title} onChange={(e) => setTitle(e.target.value)} data-testid="docs-title" />
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-sm">{t('collabDocs.site_id')}
                <input className="input mt-1 w-full" value={siteId} onChange={(e) => setSiteId(e.target.value)} data-testid="docs-site" placeholder={t('collabDocs.optional')} />
              </label>
              <label className="text-sm">{t('collabDocs.task_id')}
                <input className="input mt-1 w-full" value={taskId} onChange={(e) => setTaskId(e.target.value)} data-testid="docs-task" placeholder={t('collabDocs.optional')} />
              </label>
              <label className="text-sm">{t('collabDocs.register_key')}
                <input className="input mt-1 w-full" value={registerKey} onChange={(e) => setRegisterKey(e.target.value)} data-testid="docs-register" placeholder={t('collabDocs.optional')} />
              </label>
              <label className="text-sm">{t('collabDocs.record_id')}
                <input className="input mt-1 w-full" value={recordId} onChange={(e) => setRecordId(e.target.value)} data-testid="docs-record" placeholder={t('collabDocs.optional')} />
              </label>
            </div>
            {editors.length > 0 && <p className="text-xs text-mute" data-testid="docs-editors">{t('collabDocs.editing_now')}: {editors.map((e) => e.display_name).join(', ')}</p>}
            <RichDocEditor value={blocks} onChange={setBlocks} testid="docs-editor" />
            <div className="flex gap-2">
              <button type="button" className="btn" data-testid="docs-save" disabled={!title.trim() || save.isPending} onClick={submit}>{t('common.save')}</button>
              <button type="button" className="btn" onClick={() => setEditing(false)}>{t('common.cancel')}</button>
            </div>
            {save.isError && <p className="text-sm text-lateInk">{t('common.error')}</p>}
          </div>
        ) : id && page ? (
          <article>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="min-w-0 flex-1 text-xl font-bold">{page.title}</h2>
              {editors.length > 0 && <span className="chip bg-doneBg text-doneInk" data-testid="docs-editors">{t('collabDocs.editing_now')}: {editors.map((e) => e.display_name).join(', ')}</span>}
            </div>
            <p className="text-sm text-mute">
              {page.site_id ? `${t('collabDocs.linked_site')}: ${page.site_id} · ` : ''}
              {page.task_id ? `${t('collabDocs.linked_task')}: ${page.task_id} · ` : ''}
              {page.register_key ? `${t('collabDocs.linked_record')}: ${page.register_key} · ` : ''}
              {new Date(page.updated_at).toLocaleString()}
            </p>
            <div className="mt-3" onMouseUp={onSelect}>
              <DocBlocksView blocks={page.body} />
            </div>
            {selection && (
              <div className="mt-2 rounded border border-line bg-card2 p-2 text-sm" data-testid="docs-selection">
                <p className="mb-1 truncate text-mute">“{selection}”</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn px-2 py-1 text-xs" data-testid="docs-comment-on" onClick={() => document.getElementById('docs-comment-body')?.focus()}><MessageSquare size={13} aria-hidden /> {t('collabDocs.comment_on')}</button>
                  <button type="button" className="btn px-2 py-1 text-xs" data-testid="docs-to-task" disabled={textToTask.isPending || (!page.task_id && !taskId)}
                    onClick={() => textToTask.mutate({ task_id: (page.task_id ?? taskId.trim()) || null, text: selection }, { onSuccess: () => setSelection('') })}>
                    {t('collabDocs.convert_to_task')}
                  </button>
                </div>
                {textToTask.isSuccess && <p className="mt-1 text-xs text-doneInk">{t('collabDocs.task_created')}</p>}
                {textToTask.isError && <p className="mt-1 text-xs text-lateInk">{t('common.error')}</p>}
              </div>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className="btn" data-testid="docs-edit" onClick={startEdit}>{t('common.edit')}</button>
              <a className="btn" data-testid="docs-pdf" href={docPdfUrl(page.id, share)} download>{t('collabDocs.export_pdf')}</a>
              {page.can_share ? (
                <>
                  {mintedToken && (
                    <button type="button" className="btn" data-testid="docs-copy-link" onClick={() => { void navigator.clipboard?.writeText(docShareUrl(page.id, mintedToken)).then(() => setCopied(true)).catch((err) => { console.warn('Docs.tsx: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; }); }}><Link2 size={14} aria-hidden /> {copied ? t('collabDocs.copied') : t('collabDocs.copy_link')}</button>
                  )}
                  <button type="button" className="btn" data-testid="docs-share-on" onClick={() => shareMut.mutate({ enabled: true }, { onSuccess: (p) => { setMintedToken(p.share_token); setCopied(false); } })}><Share2 size={14} aria-hidden /> {page.share_enabled ? t('collabDocs.share_regenerate') : t('collabDocs.share_on')}</button>
                  {page.share_enabled && (
                    <button type="button" className="btn" data-testid="docs-share-off" onClick={() => shareMut.mutate({ enabled: false }, { onSuccess: () => setMintedToken(null) })}>{t('collabDocs.share_off')}</button>
                  )}
                </>
              ) : null}
            </div>
            <section className="mt-5 space-y-2" aria-label={t('collabDocs.comments')}>
              <h3 className="flex items-center gap-1 font-semibold"><MessageSquare size={14} aria-hidden /> {t('collabDocs.comments')} ({comments.filter((c) => !c.resolved).length})</h3>
              {comments.length === 0 && <p className="text-sm text-mute">{t('collabDocs.no_comments')}</p>}
              <ul className="space-y-2">
                {comments.map((c) => (
                  <li key={c.id} className={`rounded border border-line p-2 text-sm ${c.resolved ? 'opacity-60' : ''}`} data-testid={`docs-comment-${c.id}`}>
                    <p className="text-xs text-mute">“{c.anchor_text}”</p>
                    <p>{c.body}</p>
                    <div className="mt-1 flex items-center gap-2 text-xs text-mute">
                      <span>{new Date(c.created_at).toLocaleString()}</span>
                      <button type="button" className="btn px-2 py-0.5 text-xs" data-testid={`docs-comment-resolve-${c.id}`}
                        onClick={() => resolveComment.mutate({ commentId: c.id, resolved: !c.resolved })}>
                        {c.resolved ? t('collabDocs.reopen') : t('collabDocs.resolve')}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="space-y-1">
                <label className="block text-sm" htmlFor="docs-comment-body">{t('collabDocs.comment_on')}{selection ? ` — “${selection}”` : ''}</label>
                <textarea id="docs-comment-body" className="input w-full" rows={2} value={commentBody} onChange={(e) => setCommentBody(e.target.value)}
                  placeholder={t('collabDocs.comment_placeholder')} data-testid="docs-comment-body" />
                <button type="button" className="btn px-2 py-1 text-xs" data-testid="docs-comment-add" disabled={!commentBody.trim() || addComment.isPending}
                  onClick={() => addComment.mutate({ anchor_text: selection || page.title, anchor_start: 0, anchor_end: 0, body: commentBody.trim() }, { onSuccess: () => { setCommentBody(''); setSelection(''); } })}>
                  {t('collabDocs.add_comment')}
                </button>
              </div>
            </section>
          </article>
        ) : (
          <p className="text-sm text-mute">{t('collabDocs.pick')}</p>
        )}
      </section>
    </div>
  );
}
