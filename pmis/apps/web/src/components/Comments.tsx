import { Check, CornerDownRight, MessageSquare, ThumbsUp } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { usePicker } from '@/api/admin';
import { useAssignComment, useAssignedCommentSettings, useAssignmentDone, useCommentThreadSettings } from '@/api/x';
import type { Comment, UserPickerItem } from '@/api/types';
import { slashOptions, splitLinks, splitQuote } from '@/lib/commentRich';
import { insertMention, mentionQuery, mentionTokens, splitMentions } from '@/lib/x';
import { DictateButton } from './DictateButton';
import { Select } from '@/components/ui/Select';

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
type CommentSendOpts = { parent_id?: string; cell_key?: string };
type CommentSendOpts = { parent_id?: string; cell_key?: string; assignee_id?: string; assignment_due_on?: string };

/**
 * FT-38 (0.15.4286): pick the person a comment is assigned to (people search, the same list as @mentions) and an optional due date.
 * The server refuses an assignee who cannot read the record, so the list is only a help.
 */
export function AssigneePicker({ value, due, onChange, testid, requireDue }: { value: UserPickerItem | null; due: string; onChange: (u: UserPickerItem | null, due: string) => void; testid: string; requireDue?: boolean }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const found = usePicker(q);
  const options = !value && q.trim().length >= 2 ? (found.data ?? []).slice(0, 6) : [];
  return (
    <div className="relative flex flex-wrap items-center gap-2 text-xs" data-testid={testid}>
      {value ? (
        <span className="chip bg-openBg text-openInk">{value.display_name} <button type="button" className="underline" data-testid={`${testid}-clear`} aria-label={t('comment.assign_clear')} onClick={() => onChange(null, due)}>×</button></span>
      ) : (
        <input className="input w-44 py-1 text-xs" data-testid={`${testid}-search`} aria-label={t('comment.assign_search')} placeholder={t('comment.assign_search')} value={q} onChange={(e) => setQ(e.target.value)} />
      )}
      <label className="flex items-center gap-1 text-mute">{t('comment.assign_due')}{requireDue ? ' *' : ''}
        <input type="date" className="input w-auto py-1 text-xs" data-testid={`${testid}-due`} value={due} onChange={(e) => onChange(value, e.target.value)} />
      </label>
      {options.length > 0 && (
        <ul role="listbox" aria-label={t('mention.people')} className="card absolute start-0 top-full z-10 mt-1 max-h-48 w-56 overflow-y-auto p-1">
          {options.map((u) => (
            <li key={u.id}><button type="button" role="option" aria-selected={false} data-testid={`${testid}-opt-${u.employee_id}`} className="flex w-full justify-between gap-2 rounded px-2 py-1 text-start hover:bg-hover" onClick={() => { onChange(u, due); setQ(''); }}><span>{u.display_name}</span><span className="mono text-mute">{u.employee_id}</span></button></li>
          ))}
        </ul>
      )}
    </div>
  );
}
export function CommentsPanel({ items, loaded, pending, onSend, onReact, onToggleResolved, error, heading, cells }: {
  items: Comment[] | undefined; loaded: boolean; pending: boolean; onSend: (body: string, mentionIds: string[], opts?: CommentSendOpts) => void;
  onReact?: (commentId: string, emoji: string, on: boolean) => void; onToggleResolved?: (commentId: string, resolved: boolean) => void;
  error?: ReactNode; heading?: string; cells?: { key: string; label: string }[];
}) {
  const { t } = useTranslation();
  const threads = useCommentThreadSettings().data?.enabled !== false;
  const acfg = useAssignedCommentSettings().data;
  const assignOn = acfg?.enabled !== false;
  const assign = useAssignComment(), done = useAssignmentDone();
  const [assignFor, setAssignFor] = useState<string | null>(null);
  const [pickAssignee, setPickAssignee] = useState<UserPickerItem | null>(null);
  const [pickDue, setPickDue] = useState('');
  const [newAssignee, setNewAssignee] = useState<UserPickerItem | null>(null);
  const [newDue, setNewDue] = useState('');
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [cell, setCell] = useState('');
  const known = new Set((items ?? []).map((x) => x.id));
  // a reply sits under its first comment; a reply whose first comment is not in the list is shown as a comment of its own
  const tops = (items ?? []).filter((x) => !x.parent_id || !known.has(x.parent_id));
  const repliesOf = (id: string) => (items ?? []).filter((x) => x.parent_id === id);
  const cellLabel = (k: string) => cells?.find((c) => c.key === k)?.label ?? k;
  const row = (x: Comment, top: boolean) => {
    const ack = x.reactions?.find((r) => r.emoji === '👍');
    return (
      <div className={`rounded-md p-2 ${x.is_rejection_note ? 'bg-lateBg text-lateInk' : 'bg-card2'}`} data-testid={`comment-${x.id}`}>
        <b>{x.author.display_name}</b>{x.cell_key && top ? <> <span className="chip bg-openBg text-openInk" data-testid={`comment-cell-${x.id}`} title={t('comment.about_tip')}>{t('comment.about', { field: cellLabel(x.cell_key) })}</span></> : null} · <CommentBody text={x.body} />
        {!!x.mentions?.length && <p className="mt-1 text-xs text-mute" data-testid="comment-mentions">{t('mention.reached')}: {x.mentions.map((m) => m.display_name).join(', ')}</p>}
        {x.assignment && (
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs" data-testid={`comment-assignment-${x.id}`}>
            <span className={`chip ${x.assignment.done_at ? 'bg-doneBg text-doneInk' : 'bg-openBg text-openInk'}`}>{t('comment.assigned_to', { name: x.assignment.assignee.display_name })}{x.assignment.due_on ? ` · ${t('comment.assignment_due', { date: x.assignment.due_on })}` : ''} · {x.assignment.done_at ? t('comment.assignment_done') : t('comment.assignment_open')}</span>
            <button type="button" className="text-mute underline hover:bg-hover" data-testid={`comment-assignment-done-${x.id}`} disabled={done.isPending}
              onClick={() => done.mutate({ commentId: x.id, done: !x.assignment?.done_at, reason: t(x.assignment?.done_at ? 'comment.assignment_reason_reopen' : 'comment.assignment_reason_done') })}>{x.assignment.done_at ? t('comment.assignment_reopen') : t('comment.assignment_mark_done')}</button>
            <button type="button" className="text-mute underline hover:bg-hover" data-testid={`comment-unassign-${x.id}`} disabled={assign.isPending}
              onClick={() => assign.mutate({ commentId: x.id, assignee_id: null, reason: t('comment.assignment_reason_unassign') })}>{t('comment.unassign')}</button>
          </p>
        )}
        {assignOn && !x.assignment && (
          <p className="mt-1 text-xs">
            <button type="button" className="text-mute underline hover:bg-hover" data-testid={`comment-assign-${x.id}`} aria-expanded={assignFor === x.id}
              onClick={() => { setAssignFor(assignFor === x.id ? null : x.id); setPickAssignee(null); setPickDue(''); }}>{t('comment.assign')}</button>
          </p>
        )}
        {assignOn && assignFor === x.id && (
          <div className="mt-1 flex flex-wrap items-center gap-2" data-testid={`comment-assign-form-${x.id}`}>
            <AssigneePicker testid={`assign-${x.id}`} value={pickAssignee} due={pickDue} requireDue={acfg?.require_due_date} onChange={(u, d) => { setPickAssignee(u); setPickDue(d); }} />
            <button type="button" className="btn text-xs" data-testid={`comment-assign-save-${x.id}`} disabled={!pickAssignee || (!!acfg?.require_due_date && !pickDue) || assign.isPending}
              onClick={() => pickAssignee && assign.mutate({ commentId: x.id, assignee_id: pickAssignee.id, due_on: pickDue || null, reason: t('comment.assignment_reason_assign') }, { onSuccess: () => setAssignFor(null) })}>{t('comment.assign_save')}</button>
            {assign.isError && <span role="alert" className="text-lateInk" data-testid={`comment-assign-error-${x.id}`}>{t('comment.assign_error')}</span>}
          </div>
        )}
        {(onReact || onToggleResolved || (threads && top)) && (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs" data-testid={`comment-actions-${x.id}`}>
            {onReact && (
              <button type="button" aria-pressed={!!ack?.mine} title={ack?.mine ? t('comment.react_ack') : t('comment.react')} data-testid={`comment-react-${x.id}`}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 ${ack?.mine ? 'border-openInk bg-openBg text-openInk' : 'border-line text-mute hover:bg-hover'}`}
                onClick={() => onReact(x.id, '👍', !ack?.mine)}>
                <ThumbsUp size={12} aria-hidden />{t('comment.react_ack')}{ack?.count ? <span className="font-semibold" data-testid={`comment-react-count-${x.id}`}>{ack.count}</span> : null}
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
      {threads && !!cells?.length && (
        <label className="mt-2 flex items-center gap-2 text-xs text-mute">{t('comment.about_field')}
          <Select className="input w-auto py-1 text-xs" data-testid="comment-cell" value={cell} onChange={(e) => setCell(e.target.value)}>
            <option value="">{t('comment.about_none')}</option>
            {cells.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </Select>
        </label>
      )}
      {assignOn && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-mute">{t('comment.assign_on_send')}
          <AssigneePicker testid="comment-new-assign" value={newAssignee} due={newDue} requireDue={acfg?.require_due_date} onChange={(u, d) => { setNewAssignee(u); setNewDue(d); }} />
        </div>
      )}
      <MentionBox label={t('drawer.comment_label')} pending={pending} onSend={(body, ids) => {
        const o: CommentSendOpts = { ...(threads && cell ? { cell_key: cell } : {}), ...(assignOn && newAssignee ? { assignee_id: newAssignee.id, ...(newDue ? { assignment_due_on: newDue } : {}) } : {}) };
        onSend(body, ids, Object.keys(o).length ? o : undefined); setCell(''); setNewAssignee(null); setNewDue('');
      }} />
    </section>
  );
}
