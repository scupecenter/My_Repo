import { ArrowLeft, Paperclip, Send, SquarePen, X } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMe } from '@/api/hooks';
import { downloadChatAttachment, useMarkRead, useMessageContacts, useMessageThreads, useReply, useStartThread, useThread, useUploadChatAttachment } from '@/api/msg';
import type { MessageAttachment, MessageItem, MessageThread, MessageThreadSummary, UserPickerItem } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { PeoplePicker } from '@/components/PeoplePicker';
import { SavedViews } from '@/components/SavedViews';
import { PersonTag } from '@/components/PersonTag';
import { fmtDateTime } from '@/lib/time';
import { insertMention, mentionQuery, splitMentions } from '@/lib/x';

const SUBJECT_MAX = 200, BODY_MAX = 5000;

function IdChip({ id }: { id?: string | null }) {
  return id ? <span className="mono rounded bg-card2 px-1 text-xs text-mute">{id}</span> : null;
}

function ThreadRow({ th, active }: { th: MessageThreadSummary; active: boolean }) {
  const { t, i18n } = useTranslation();
  return (
    <li>
      <Link to={`/messages/${th.id}`} data-testid={`thread-${th.id}`} aria-current={active ? 'true' : undefined} data-unread={th.unread ? 'true' : 'false'}
        className={`block border-b border-line p-3 hover:bg-hover ${active ? 'border-s-2 border-s-accent bg-sideOn' : ''}`}>
        <div className="flex items-center gap-2">
          {th.unread && <span data-testid={`thread-unread-${th.id}`} className="h-2 w-2 shrink-0 rounded-full bg-accent"><span className="sr-only">{t('messages.unread')}</span></span>}
          <span className={`min-w-0 flex-1 truncate ${th.unread ? 'font-bold' : 'font-semibold'}`} dir="auto" data-testid={`thread-subject-${th.id}`}>{th.subject}</span>
          <span className="shrink-0 text-xs text-mute">{fmtDateTime(th.last_message_at, i18n.language)}</span>
        </div>
        <div className="mt-0.5 flex items-center gap-1 text-sm text-mute"><span className="truncate">{th.other.display_name}</span><IdChip id={th.other.employee_id} /></div>
        {th.last_message_preview && <p className="mt-0.5 truncate text-sm text-mute" dir="auto" data-testid={`thread-preview-${th.id}`}>{th.last_message_preview}</p>}
      </Link>
    </li>
  );
}

function Bubble({ m, testid, label, threadId }: { m: MessageItem; testid: string; label?: string; threadId?: string }) {
  const { t, i18n } = useTranslation();
  return (
    <article data-testid={testid} className="card p-3">
      <header className="mb-1 flex flex-wrap items-center gap-2 text-sm">
        <PersonTag name={m.author.display_name} employeeId={m.author.employee_id} />
        <span className="text-xs text-mute">{fmtDateTime(m.created_at, i18n.language)}</span>
        {label && <span className="chip bg-openBg text-openInk">{label}</span>}
      </header>
      {/* Plain text only: line breaks kept, nothing is rendered as HTML. @1234 tokens show as chips (FT-10). */}
      <div className="whitespace-pre-wrap break-words" dir="auto" data-testid={`${testid}-body`}>{splitMentions(m.body).map((p, i) => (p.token ? <span key={i} className="chip mono mx-0.5 bg-openBg text-openInk" data-testid="mention-token">{p.text}</span> : <span key={i}>{p.text}</span>))}</div>
      {(m.attachments?.length ?? 0) > 0 && (
        <ul className="mt-2 space-y-1" data-testid={`${testid}-attachments`}>
          {m.attachments!.map((a: MessageAttachment) => (
            <li key={a.id}><button type="button" className="btn px-2 py-1 text-xs" data-testid={`attachment-${a.id}`} aria-label={t('messages.download', { name: a.original_name })} onClick={() => { if (threadId) void downloadChatAttachment(threadId, a).catch(() => undefined); }}><Paperclip size={14} aria-hidden />{a.original_name} <span className="text-mute">({Math.round(a.size_bytes / 1024)} KB)</span></button></li>
          ))}
        </ul>
      )}
    </article>
  );
}

/** FT-10: the `@` suggestion for the one other person of a 1:1 thread (or the chosen recipient). */
function MentionSuggest({ text, other, onPick }: { text: string; other: { id: string; display_name: string; employee_id?: string | null } | undefined; onPick: (next: string) => void }) {
  const q = mentionQuery(text);
  if (q === null || !other?.employee_id || !other.employee_id.startsWith(q)) return null;
  return (
    <button type="button" className="btn px-2 py-1 text-xs" data-testid="mention-suggest" onClick={() => onPick(insertMention(text, other.employee_id!))}>
      {other.display_name} (@{other.employee_id})
    </button>
  );
}

function ThreadView({ id }: { id: string }) {
  const { t } = useTranslation();
  const me = useMe(true);
  const q = useThread(id);
  const read = useMarkRead();
  const reply = useReply(id);
  const upload = useUploadChatAttachment(id);
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // Opening a thread marks it read, once per thread.
  const { mutate: markRead } = read;
  const loaded = q.data?.id;
  useEffect(() => { if (loaded) markRead(loaded); }, [loaded, markRead]);
  if (q.isError) return <p role="alert" data-testid="thread-missing" className="p-6 text-mute">{t('messages.missing')}</p>;
  const th: MessageThread | undefined = q.data;
  if (!th) return <p className="p-6 text-mute">{t('common.loading')}</p>;
  const replies = [...th.replies].sort((a, b) => b.created_at.localeCompare(a.created_at)); // newest first, whatever the order of arrival
  const author = { id: me.data?.user.id ?? '', display_name: me.data?.user.display_name ?? '', employee_id: me.data?.user.employee_id ?? null };
  const other = th.participants.find((p) => p.id !== author.id);
  const send = async () => {
    const text = body.trim();
    if (!text) return; // a message still needs its text; files alone do not send
    setUploading(true);
    try {
      const attachment_ids: string[] = [];
      for (const f of files) attachment_ids.push((await upload.mutateAsync({ file: f })).id);
      const mention_user_ids = undefined; // the server resolves @1234 tokens in the text; explicit ids are for other clients
      setBody('');
      setFiles([]);
      reply.mutate({ body: text, author, mention_user_ids, attachment_ids: attachment_ids.length ? attachment_ids : undefined }, { onError: () => setBody(text) }); // the text comes back with the error
    } finally {
      setUploading(false);
    }
  };
  return (
    <div className="space-y-3 p-4" data-testid="thread-detail">
      <UnsavedGuard scope="composers" dirty={!!body.trim()} label={t('ui.guard_message')} onSave={() => { send(); return true; }} />
      <Link to="/messages" className="btn md:hidden" data-testid="thread-back"><ArrowLeft size={14} className="rtl:rotate-180" />{t('messages.back')}</Link>
      <div>
        <h2 className="text-xl font-bold" dir="auto" data-testid="thread-title">{th.subject}</h2>
        <p className="flex flex-wrap items-center gap-1 text-sm text-mute">{t('messages.between')} {th.participants.map((p, i) => <span key={p.id}>{i > 0 && <span className="me-1">·</span>}<PersonTag name={p.display_name} employeeId={p.employee_id} /></span>)}</p>
      </div>
      <Bubble m={th.original} testid="msg-original" label={t('messages.original')} threadId={id} />
      <div className="card p-3" data-testid="reply-box">
        <label htmlFor="reply-body" className="text-sm font-semibold">{t('messages.reply')}</label>
        <textarea id="reply-body" data-testid="reply-body" className="input mt-1 min-h-20" maxLength={BODY_MAX} placeholder={t('messages.reply_placeholder')} value={body} onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }} />
        <p className="mt-1 text-xs text-mute" data-testid="reply-mention-hint">{t('messages.mention_hint')}</p>
        <div className="mt-1 flex flex-wrap items-center gap-2"><MentionSuggest text={body} other={other} onPick={setBody} />
          <input ref={fileRef} type="file" multiple className="hidden" data-testid="reply-file" aria-label={t('messages.attach')} onChange={(e) => { setFiles((prev) => [...prev, ...Array.from(e.target.files ?? [])].slice(0, 10)); e.target.value = ''; }} />
          <button type="button" className="btn px-2 py-1 text-xs" data-testid="reply-attach" disabled={uploading || files.length >= 10} onClick={() => fileRef.current?.click()}><Paperclip size={14} aria-hidden />{t('messages.attach')}</button>
          <span className="text-xs text-mute">{t('messages.attach_hint')}</span>
        </div>
        {files.length > 0 && (
          <ul className="mt-2 space-y-1" data-testid="reply-files">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-2 text-sm"><Paperclip size={14} aria-hidden /><span className="min-w-0 flex-1 truncate">{f.name}</span><button type="button" className="btn px-2 py-1 text-xs" data-testid={`reply-file-remove-${i}`} aria-label={t('messages.remove_attachment', { name: f.name })} onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}><X size={14} aria-hidden /></button></li>
            ))}
          </ul>
        )}
        {reply.isError && <p role="alert" data-testid="reply-error" className="mt-1 text-lateInk">{errText(reply.error, t)}</p>}
        {upload.isError && <p role="alert" data-testid="reply-upload-error" className="mt-1 text-lateInk">{errText(upload.error, t)}</p>}
        <div className="mt-2 flex justify-end"><button className="btn btn-accent" data-testid="reply-send" disabled={!body.trim() || reply.isPending || uploading} onClick={() => void send()}><Send size={14} className="rtl:-scale-x-100" />{t('messages.send')}</button></div>
      </div>
      <section aria-label={t('messages.replies')} data-testid="reply-list" className="space-y-2">
        <h3 className="text-sm font-semibold text-mute">{t('messages.replies_newest', { count: replies.length })}</h3>
        {replies.length === 0 && <p className="text-sm text-mute" data-testid="replies-empty">{t('messages.no_replies')}</p>}
        {replies.map((r) => <Bubble key={r.id} m={r} testid={`reply-${r.id}`} threadId={id} />)}
      </section>
    </div>
  );
}

export function NewMessageDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const contacts = useMessageContacts();
  const start = useStartThread();
  const upload = useUploadChatAttachment(null);
  const [to, setTo] = useState('');
  const [picked, setPicked] = useState<UserPickerItem[]>([]);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const c = contacts.data;
  const anyone = !!c?.can_message_anyone;
  const options = c ? [...(c.manager ? [{ ...c.manager, rel: 'manager' as const }] : []), ...c.reports.map((r) => ({ ...r, rel: 'report' as const }))] : [];
  // With a single contact (usually the direct manager) it is chosen already.
  const target = anyone ? picked[0]?.id : to || (options.length === 1 ? options[0]!.id : '');
  const recipient = anyone ? picked[0] : options.find((o) => o.id === target);
  const none = !!c && !anyone && options.length === 0;
  const sendNew = async () => {
    if (!target || !subject.trim() || !body.trim()) return;
    setUploading(true);
    try {
      const attachment_ids: string[] = [];
      for (const f of files) attachment_ids.push((await upload.mutateAsync({ file: f })).id);
      start.mutate({ to_user_id: target!, subject: subject.trim(), body, attachment_ids: attachment_ids.length ? attachment_ids : undefined }, { onSuccess: (th) => { onClose(); nav(`/messages/${th.id}`); } });
    } finally {
      setUploading(false);
    }
  };
  return (
    <FormDialog open onClose={onClose} testid="new-message" withReason={false} title={t('messages.new')} submitLabel={t('messages.send')} busy={start.isPending || uploading} disabled={!target || !subject.trim() || !body.trim() || uploading}
      error={start.isError ? errText(start.error, t) : null}
      onSubmit={() => void sendNew()}>
      {anyone ? (
        <div><span className="text-sm font-semibold">{t('messages.to')}</span><PeoplePicker id="new-message-picker" single value={picked} onChange={setPicked} /></div>
      ) : (
        <label className="block text-sm font-semibold">{t('messages.to')}
          <select className="input mt-1 font-normal" data-testid="new-message-to" value={target ?? ''} disabled={none} onChange={(e) => setTo(e.target.value)}>
            <option value="">{t('messages.choose')}</option>
            {options.map((o) => <option key={o.id} value={o.id} data-testid={`new-message-opt-${o.employee_id}`}>{o.display_name} ({o.employee_id}) — {t(o.rel === 'manager' ? 'messages.rel_manager' : 'messages.rel_report')}</option>)}
          </select>
        </label>
      )}
      {none && <p className="rounded-md bg-waitBg p-2 text-sm text-waitInk" data-testid="new-message-none">{t('messages.no_contacts')}</p>}
      <label className="block text-sm font-semibold">{t('messages.subject')}<input className="input mt-1 font-normal" data-testid="new-message-subject" maxLength={SUBJECT_MAX} value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
      <label className="block text-sm font-semibold">{t('messages.body')}<textarea className="input mt-1 min-h-28 font-normal" data-testid="new-message-body" maxLength={BODY_MAX} value={body} onChange={(e) => setBody(e.target.value)} /></label>
      <p className="mt-1 text-xs text-mute" data-testid="new-message-mention-hint">{t('messages.mention_hint')}</p>
      <div className="mt-1 flex flex-wrap items-center gap-2"><MentionSuggest text={body} other={recipient} onPick={setBody} />
        <input ref={fileRef} type="file" multiple className="hidden" data-testid="new-message-file" aria-label={t('messages.attach')} onChange={(e) => { setFiles((prev) => [...prev, ...Array.from(e.target.files ?? [])].slice(0, 10)); e.target.value = ''; }} />
        <button type="button" className="btn px-2 py-1 text-xs" data-testid="new-message-attach" disabled={uploading || files.length >= 10} onClick={() => fileRef.current?.click()}><Paperclip size={14} aria-hidden />{t('messages.attach')}</button>
        <span className="text-xs text-mute">{t('messages.attach_hint')}</span>
      </div>
      {files.length > 0 && (
        <ul className="mt-2 space-y-1" data-testid="new-message-files">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2 text-sm"><Paperclip size={14} aria-hidden /><span className="min-w-0 flex-1 truncate">{f.name}</span><button type="button" className="btn px-2 py-1 text-xs" data-testid={`new-message-file-remove-${i}`} aria-label={t('messages.remove_attachment', { name: f.name })} onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}><X size={14} aria-hidden /></button></li>
          ))}
        </ul>
      )}
      {upload.isError && <p role="alert" data-testid="new-message-upload-error" className="mt-1 text-lateInk">{errText(upload.error, t)}</p>}
    </FormDialog>
  );
}

/** Messages: my threads on one side, the open thread on the other (`/messages` and `/messages/:threadId`). */
export function Messages() {
  const { t } = useTranslation();
  const { threadId } = useParams();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [composing, setComposing] = useState(false);
  const list = useMessageThreads(unreadOnly);
  const items = list.data?.items ?? [];
  return (
    <div data-testid="page-messages">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h1 className="me-auto text-2xl font-bold">{t('nav.messages')}</h1>
        <button className="btn btn-accent" data-testid="messages-new" onClick={() => setComposing(true)}><SquarePen size={16} />{t('messages.new')}</button>
      </div>
      <div className="card grid min-h-[calc(100dvh-9rem)] overflow-hidden md:grid-cols-[22rem_1fr]">
        <div className={`${threadId ? 'hidden md:block' : ''} border-e border-line`}>
          <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
            <SavedViews<Record<string, unknown>> screen="messages" value={{ unread: unreadOnly }} empty={{ unread: false }} onApply={(v) => setUnreadOnly(v.unread === true)} />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="messages-unread-only" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />{t('messages.unread_only')}</label>
            <span className="ms-auto text-xs text-mute" data-testid="messages-unread-total">{t('messages.unread_count', { count: list.data?.unread_total ?? 0 })}</span>
          </div>
          <ul data-testid="thread-list" aria-label={t('nav.messages')}>
            {items.map((th) => <ThreadRow key={th.id} th={th} active={th.id === threadId} />)}
          </ul>
          {list.isSuccess && !items.length && <p className="p-6 text-center text-mute" data-testid="threads-empty">{t(unreadOnly ? 'messages.empty_unread' : 'messages.empty')}</p>}
        </div>
        <div className={threadId ? '' : 'hidden md:block'}>
          {threadId ? <ThreadView key={threadId} id={threadId} /> : <p className="p-10 text-center text-mute" data-testid="thread-none">{t('messages.pick')}</p>}
        </div>
      </div>
      {composing && <NewMessageDialog onClose={() => setComposing(false)} />}
    </div>
  );
}
