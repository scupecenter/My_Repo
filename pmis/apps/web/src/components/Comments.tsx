import { Check, CornerDownRight, MessageSquare, Pencil, ThumbsUp } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { usePicker } from '@/api/admin';
import { useMe } from '@/api/hooks';
import { useCommentThreadSettings } from '@/api/x';
import type { Comment, UserPickerItem } from '@/api/types';
import { slashOptions, splitLinks, splitQuote } from '@/lib/commentRich';
import { insertMention, mentionQuery, mentionTokens, splitMentions } from '@/lib/x';
import { DictateButton } from './DictateButton';

/** The text of a comment with each `@1234` token shown as a chip. */
export function CommentBody({ text }: { text: string }) {
  const { quote, rest } = splitQuote(text);
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return (
    <>
      {quote !== null && <blockquote className="mb-1 border-s-2 border-line ps-2 text-xs text-mute" data-testid="comment-quote">{quote}</blockquote>}
      {splitLinks(rest, origin).map((l, i) => l.href
        ? <a key={i} href={l.href} className="chip mx-0.5 bg-openBg text-openInk" data-testid="link-preview" title={l.text}>{l.label}</a>
        : <span key={i}>{splitMentions(l.text).map((p, j) => (p.token ? <span key={j} className="chip mono mx-0.5 bg-openBg text-openInk" data-testid="mention-token">{p.text}</span> : <span key={j}>{p.text}</span>))}</span>)}
    </>
  );
}

/**
 * X3: the box of a comment with @mentions. Typing `@` and two letters offers registered people; picking one writes their `@<employee id>` token, which the server
 * resolves like `mention_user_ids`. The server notifies and names only the people who can read the item, and says nothing about anyone else, so the list of names
 * under a saved comment is the truth about who was reached.
 */
export function MentionBox({ onSend, pending, label, suffix = '' }: { onSend: (body: string, mentionIds: string[]) => void; pending: boolean; label: string; /** N-062: a second box on the page (a reply) gets its own test ids */ suffix?: string }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<UserPickerItem[]>([]);
  const q = mentionQuery(text);
  const slash = slashOptions(text);
  const today = new Date().toISOString().slice(0, 10);
  const found = usePicker(q ?? '');
  const options = q !== null && q.length >= 2 ? (found.data ?? []).filter((u) => !!u.employee_id).slice(0, 6) : [];
  const choose = (u: UserPickerItem) => { setText((x) => insertMention(x, u.employee_id ?? '')); setPicked((p) => (p.some((x) => x.id === u.id) ? p : [...p, u])); };
  const send = () => {
    const ids = picked.filter((u) => mentionTokens(text).includes(u.employee_id ?? '')).map((u) => u.id);
    onSend(text.trim(), ids);
    setText('');
    setPicked([]);
  };
  return (
    <div className="relative mt-2">
      <UnsavedGuard scope="composers" dirty={!!text.trim()} label={t('ui.guard_comment')} onSave={() => { send(); return true; }} />
      <div className="flex gap-2">
        <input className="input" data-testid={`comment-input${suffix}`} aria-label={label} aria-autocomplete="list" aria-expanded={options.length > 0} placeholder={t('mention.placeholder')} value={text}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && options.length) { e.stopPropagation(); setText((x) => x.replace(/@[^\s@()]*$/, '')); } }} />
        {/* Item 14 widened: voice capture on the comment box of every record screen (tasks and register records share this box). Renders nothing without speech recognition. */}
        <DictateButton testid="comment-dictate" onText={(said) => setText((cur) => (cur.trim() ? `${cur.trim()} ${said}` : said))} />
        <button className="btn" data-testid={`comment-send${suffix}`} disabled={!text.trim() || pending} onClick={send}>{t('drawer.send')}</button>
      </div>
      {slash.length > 0 && (
        <ul role="listbox" aria-label={t('slash.title')} data-testid="slash-list" className="card absolute inset-x-0 z-10 mt-1 p-1">
          {slash.map((c) => (
            <li key={c.cmd}><button type="button" role="option" aria-selected={false} data-testid={`slash-opt-${c.cmd}`} className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-start text-sm hover:bg-hover" onClick={() => setText(c.text(today))}><span className="mono">/{c.cmd}</span><span className="text-xs text-mute">{t(c.key)}</span></button></li>))}
        </ul>)}
      {options.length > 0 && (
        <ul role="listbox" aria-label={t('mention.people')} data-testid="mention-list" className="card absolute inset-x-0 z-10 mt-1 max-h-48 overflow-y-auto p-1">
          {options.map((u) => (
            <li key={u.id}>
              <button type="button" role="option" aria-selected={false} data-testid={`mention-opt-${u.employee_id}`} className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-start text-sm hover:bg-hover" onClick={() => choose(u)}>
                <span>{u.display_name}</span><span className="mono text-xs text-mute">@{u.employee_id}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-1 text-xs text-mute">{t('mention.hint')}</p>
    </div>
  );
}

/**
 * A comment thread (task or register record): the list, the people each comment reached, and the box. The parent invalidates its own query after a send.
 * PM item 18 (0.15.247): each comment carries a 👍 "acknowledged" toggle and can be marked resolved; the parent passes the two handlers and
 * invalidates its own query after each toggle.
 * N-062 (0.15.833): a comment can be answered (one level of replies, shown under it), and a comment can be about one field of the record (`cells` lists the
 * fields the box offers). Resolving the first comment closes the thread. Both are on by default and switched in Settings > Notifications > Comment threads.
 */
export type CommentSendOpts = { parent_id?: string; cell_key?: string };
/** WF-07 (0.15.8032): the author edits a comment for 15 minutes; the server decides, this only hides the button once the window has passed. */
export const COMMENT_EDIT_MS = 15 * 60 * 1000;
export function CommentsPanel({ items, loaded, pending, onSend, onReact, onToggleResolved, onEdit, editError, error, heading, cells }: {
  items: Comment[] | undefined; loaded: boolean; pending: boolean; onSend: (body: string, mentionIds: string[], opts?: CommentSendOpts) => void;
  onReact?: (commentId: string, emoji: string, on: boolean) => void; onToggleResolved?: (commentId: string, resolved: boolean) => void;
  /** WF-07: save an edited text of the caller's own comment; `editError` is the server's refusal, shown under the list */
  onEdit?: (commentId: string, body: string) => void; editError?: ReactNode;
  error?: ReactNode; heading?: string; cells?: { key: string; label: string }[];
}) {
  const { t } = useTranslation();
  const threads = useCommentThreadSettings().data?.enabled !== false;
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [cell, setCell] = useState('');
  const me = useMe(!!onEdit).data?.user.id;
  const [editing, setEditing] = useState<{ id: string; draft: string } | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  const [now] = useState(() => Date.now()); // when the panel opened: the 15-minute edit window is checked against it, kept out of render
  const known = new Set((items ?? []).map((x) => x.id));
  // a reply sits under its first comment; a reply whose first comment is not in the list is shown as a comment of its own
  const tops = (items ?? []).filter((x) => !x.parent_id || !known.has(x.parent_id));
  const repliesOf = (id: string) => (items ?? []).filter((x) => x.parent_id === id);
  const cellLabel = (k: string) => cells?.find((c) => c.key === k)?.label ?? k;
  const row = (x: Comment, top: boolean) => {
    const ack = x.reactions?.find((r) => r.emoji === '👍');
    return (
      <div className={`rounded-md p-2 ${x.is_rejection_note ? 'bg-lateBg text-lateInk' : 'bg-card2'}`} data-testid={`comment-${x.id}`}>
        <b>{x.author.display_name}</b>{x.cell_key && top ? <> <span className="chip bg-openBg text-openInk" data-testid={`comment-cell-${x.id}`} title={t('comment.about_tip')}>{t('comment.about', { field: cellLabel(x.cell_key) })}</span></> : null} · {editing?.id === x.id ? (
          <span className="mt-1 flex gap-2">
            <input className="input" autoFocus aria-label={t('comment.edit_label')} data-testid={`comment-edit-input-${x.id}`} value={editing.draft}
              onChange={(e) => setEditing({ id: x.id, draft: e.target.value })} onKeyDown={(e) => { if (e.key === 'Escape') setEditing(null); }} />
            <button type="button" className="btn" data-testid={`comment-edit-save-${x.id}`} disabled={!editing.draft.trim() || editing.draft.trim() === x.body}
              onClick={() => { onEdit?.(x.id, editing.draft.trim()); setEditing(null); }}>{t('comment.edit_save')}</button>
            <button type="button" className="btn" data-testid={`comment-edit-cancel-${x.id}`} onClick={() => setEditing(null)}>{t('comment.edit_cancel')}</button>
          </span>
        ) : <CommentBody text={x.body} />}
        {x.edited_at && (
          <>
            {' '}<button type="button" className="chip bg-card text-mute" title={t('comment.edited_tip')} aria-expanded={history === x.id} data-testid={`comment-edited-${x.id}`}
              onClick={() => setHistory(history === x.id ? null : x.id)}>{t('comment.edited')}</button>
            {history === x.id && (
              <ul className="mt-1 space-y-1 border-s border-line ps-2 text-xs text-mute" aria-label={t('comment.history')} data-testid={`comment-history-${x.id}`}>
                {(x.edit_history ?? []).map((h, i) => <li key={i}><span className="block">{t('comment.history_item', { when: new Date(h.replaced_at).toLocaleString() })}</span><span className="whitespace-pre-wrap">{h.body}</span></li>)}
              </ul>
            )}
          </>
        )}
        {!!x.mentions?.length && <p className="mt-1 text-xs text-mute" data-testid="comment-mentions">{t('mention.reached')}: {x.mentions.map((m) => m.display_name).join(', ')}</p>}
        {(onReact || onToggleResolved || onEdit || (threads && top)) && (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs" data-testid={`comment-actions-${x.id}`}>
            {onReact && (
              <button type="button" aria-pressed={!!ack?.mine} title={ack?.mine ? t('comment.react_ack') : t('comment.react')} data-testid={`comment-react-${x.id}`}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 ${ack?.mine ? 'border-openInk bg-openBg text-openInk' : 'border-line text-mute hover:bg-hover'}`}
                onClick={() => onReact(x.id, '👍', !ack?.mine)}>
                <ThumbsUp size={12} aria-hidden />{t('comment.react_ack')}{ack?.count ? <span className="font-semibold" data-testid={`comment-react-count-${x.id}`}>{ack.count}</span> : null}
              </button>
            )}
            {onEdit && me === x.author.id && !x.is_rejection_note && now - new Date(x.created_at).getTime() <= COMMENT_EDIT_MS && (
              <button type="button" className="inline-flex items-center gap-1 text-mute underline hover:bg-hover" data-testid={`comment-edit-${x.id}`} title={t('comment.edit_tip')} aria-label={t('comment.edit_tip')}
                onClick={() => setEditing({ id: x.id, draft: x.body })}>
                <Pencil size={12} aria-hidden />{t('comment.edit')}
              </button>
            )}
            {threads && top && (
              <button type="button" className="inline-flex items-center gap-1 text-mute underline hover:bg-hover" data-testid={`comment-reply-${x.id}`} title={t('comment.reply_tip')} aria-label={t('comment.reply_tip')}
                aria-expanded={replyTo === x.id} onClick={() => setReplyTo(replyTo === x.id ? null : x.id)}>
                <CornerDownRight size={12} aria-hidden />{t('comment.reply')}
              </button>
            )}
            {onToggleResolved && top && (x.resolved ? (
              <>
                <span className="chip inline-flex items-center gap-1 bg-doneBg text-doneInk" data-testid={`comment-resolved-${x.id}`}><Check size={12} aria-hidden />{t('comment.resolved')} · {x.resolved.by.display_name}</span>
                <button type="button" className="text-mute underline hover:bg-hover" data-testid={`comment-reopen-${x.id}`} onClick={() => onToggleResolved(x.id, false)}>{t('comment.reopen')}</button>
              </>
            ) : (
              <button type="button" className="text-mute underline hover:bg-hover" data-testid={`comment-resolve-${x.id}`} onClick={() => onToggleResolved(x.id, true)}>{t('comment.resolve')}</button>
            ))}
          </div>
        )}
      </div>
    );
  };
  return (
    <section aria-labelledby="dr-comments">
      <h3 id="dr-comments" className="mb-1 flex items-center gap-1 font-semibold"><MessageSquare size={14} />{heading ?? t('drawer.comments')}</h3>
      <ul data-testid="comment-list" className="space-y-1 text-sm">
        {tops.map((x) => {
          const replies = repliesOf(x.id);
          return (
            <li key={x.id}>
              {row(x, true)}
              {(replies.length > 0 || replyTo === x.id) && (
                <ul className="ms-4 mt-1 space-y-1 border-s border-line ps-2" data-testid={`comment-replies-${x.id}`}>
                  {replies.map((r) => <li key={r.id}>{row(r, false)}</li>)}
                  {replyTo === x.id && (
                    <li>
                      <MentionBox suffix={`-reply-${x.id}`} label={t('comment.reply_label')} pending={pending} onSend={(body, ids) => { onSend(body, ids, { parent_id: x.id }); setReplyTo(null); }} />
                    </li>
                  )}
                </ul>
              )}
            </li>
          );
        })}
        {loaded && !items?.length && <li className="text-mute">{t('drawer.no_comments')}</li>}
      </ul>
      {error && <p role="alert" className="mt-1 text-sm text-lateInk" data-testid="comment-error">{error}</p>}
      {editError && <p role="alert" className="mt-1 text-sm text-lateInk" data-testid="comment-edit-error">{editError}</p>}
      {threads && !!cells?.length && (
        <label className="mt-2 flex items-center gap-2 text-xs text-mute">{t('comment.about_field')}
          <select className="input w-auto py-1 text-xs" data-testid="comment-cell" value={cell} onChange={(e) => setCell(e.target.value)}>
            <option value="">{t('comment.about_none')}</option>
            {cells.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </label>
      )}
      <MentionBox label={t('drawer.comment_label')} pending={pending} onSend={(body, ids) => { onSend(body, ids, threads && cell ? { cell_key: cell } : undefined); setCell(''); }} />
    </section>
  );
}
