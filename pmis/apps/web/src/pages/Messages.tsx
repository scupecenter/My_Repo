import { Archive, ArchiveRestore, ArrowLeft, Bell, BellOff, ExternalLink, Forward, Globe, Hash, Link2, LogOut, MessagesSquare, Mic, ListPlus, Paperclip, Pencil, Pin, PinOff, Send, SmilePlus, Square, SquarePen, Trash2, UserPlus, UserMinus, Users, X } from 'lucide-react';
import { Archive, ArchiveRestore, ArrowLeft, Bell, BellOff, ExternalLink, Forward, Globe, Hash, Link2, LogOut, MessagesSquare, Mic, Paperclip, Pencil, Pin, PinOff, Lock, RotateCw, Send, SmilePlus, Square, ShieldCheck, SquarePen, Trash2, UserPlus, UserMinus, Users, X } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Fragment, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMe, useSession } from '@/api/hooks';
import { useDistributeKeys, useE2eDirectory, useE2eReply, useE2eSettings, useE2eStartThread, useThreadKeys, useUpgradeThread } from '@/api/e2e';
import type { E2eEnvelope, E2eMessageThread, E2eMessageThreadSummary } from '@/api/e2e';
import { decryptMessage, encryptMessage, generateChannelKeyBytes, getChannelKey, getDeviceKey, storeChannelKey, unwrapChannelKey, verifyDeviceCertificate, wrapChannelKey } from '@/lib/e2eCrypto';
import { downloadFile } from '@/api/client';
import {
  downloadChatAttachment, useArchiveChannel, useChannelAddMember, useChannelRemoveMember, useChannelsFeatures, useDeleteMessage, useEditMessage, useForwardMessage, useLeaveChannel, useMarkRead, useMessageContacts, useMessageFeatures, useMessageSearch, useChannelThreadRoots, useChannelThreadsFeatures, useFollowThread, usePinMessage, usePinsFeatures, usePinThread, useStartChannelThread, useReactionsFeatures, useReactToMessage, useRemoveReaction, useMessageThreads, useRenameChannel, useReply, useSetThreadPrefs, useStartChannel, useStartThread, useThread, useUploadAttachment, useUploadChatAttachment,
  useConnectSearchFeatures, type ConnectSearchFilters, type MessageExtras, useDraftFeatures, useExternalFeatures, useExternalGuests, useHideLinkPreview, useInviteExternal, useLinkPreviewFeatures, usePresenceFeatures, usePutDraft, useRemoveExternalGuest, useRevokeExternalInvite, useLinkTaskProposal, useProposeTask, useTaskProposals, useWithdrawTaskProposal,} from '@/api/msg';
import { LinkPreviewCards } from '@/components/LinkPreviewCard';
import { ChatAsk } from '@/components/ChatAsk';
import { normalizeAskExperience, useAskFeatures, useConnectAskFeatures } from '@/api/ask';
import { extractPreviewUrls, normalizePreviewUrl, previewDomain, previewUrlHash } from '@/lib/linkPreview';
import { useSites } from '@/api/sites';
import { useRegisterDefs } from '@/api/registers';
import { usePicker } from '@/api/admin';
import type { MessageItem, MessageLink, MessageLinkInput, MessageSearchHit, MessageThread, MessageThreadSummary, MessagingFeaturesState, UserPickerItem } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { PeoplePicker } from '@/components/PeoplePicker';
import { SavedViews } from '@/components/SavedViews';
import { PresenceDot } from '@/components/PresenceDot';
import { PersonTag } from '@/components/PersonTag';
import { fmtDateTime, fmtTime } from '@/lib/time';
import { LoadingSkeleton } from '@/components/States';
import { mobileSkeleton } from '@/lib/mobilePerf';
import { insertMention, mentionQuery, splitMentions as splitTokenMentions } from '@/lib/x';
import { applyMention, dedupeTargets, matchMentions, mentionQuery as mentionQueryAt, splitMentions as splitNameMentions, type MentionTarget } from '@/lib/mentions';
import { Select } from '@/components/ui/Select';

const SUBJECT_MAX = 200, BODY_MAX = 5000;

function IdChip({ id }: { id?: string | null }) {
  return id ? <span className="mono rounded bg-card2 px-1 text-xs text-mute">{id}</span> : null;
}

/** M1: the attachments of a message; downloads pass the audited door and the scan quarantine. */
function AttachmentChips({ atts, testid }: { atts: NonNullable<MessageItem['attachments']>; testid: string }) {
  const { t } = useTranslation();
  if (!atts?.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1" data-testid={`${testid}-attachments`}>
      {atts.map((a) => (
        <button key={a.id} type="button" className="chip gap-1 bg-card2 text-ink hover:bg-hover" data-testid={`${testid}-att-${a.id}`}
          title={`${a.original_name} (${Math.ceil(a.size_bytes / 1024)} KB)`}
          onClick={() => void downloadFile(`/messages/attachments/${a.id}/download`)}>
          {AUDIO_EXTS.includes(a.ext) && a.original_name.startsWith('voice-') ? <Mic size={12} /> : <Paperclip size={12} />}<span className="max-w-40 truncate">{a.original_name}</span>
        </button>
      ))}
      <span className="sr-only">{t('messages.attachments')}</span>
    </div>
  );
}

/** M1: record chips of a message - they open the record itself; the reader's own rights decide what opens. */
function LinkChips({ links, testid }: { links: NonNullable<MessageItem['links']>; testid: string }) {
  if (!links?.length) return null;
  const to = (l: MessageLink) => (l.kind === 'site' ? `/sites/${l.site_id}` : l.kind === 'register' ? `/registers/${l.register_key}` : `/registers/${l.register_key}/records/${l.entity_id}`);
  return (
    <div className="mt-2 flex flex-wrap gap-1" data-testid={`${testid}-links`}>
      {links.map((l, i) => (
        <Link key={i} to={to(l)} className="chip gap-1 bg-openBg text-openInk hover:underline" data-testid={`${testid}-link-${i}`}>
          <Link2 size={12} /><span className="mono text-xs">{l.label}</span>
        </Link>
      ))}
    </div>
  );
}

/** M1: add a record link to the message being written. */
function RecordLinkDialog({ onClose, onAdd }: { onClose: () => void; onAdd: (l: MessageLinkInput) => void }) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<'site' | 'register' | 'record'>('site');
  const [q, setQ] = useState('');
  const [reg, setReg] = useState('');
  const [entity, setEntity] = useState('');
  const sites = useSites({ q, region_id: '', scenario: '', overall_status: '', stage_code: '' }, kind === 'site' && q.trim().length >= 1);
  const defs = useRegisterDefs();
  const siteItems = sites.data?.pages[0]?.items ?? [];
  const ready = kind === 'site' ? false : kind === 'register' ? !!reg : !!reg && !!entity.trim();
  return (
    <FormDialog open onClose={onClose} testid="link-dialog" withReason={false} title={t('messages.link_add')} submitLabel={t('common.add')} disabled={!ready}
      onSubmit={() => {
        if (kind === 'register') onAdd({ kind: 'register', register_key: reg });
        else if (kind === 'record') onAdd({ kind: 'record', register_key: reg, entity_id: entity.trim() });
      }}>
      <div className="flex flex-wrap gap-2 text-sm" role="radiogroup" aria-label={t('messages.link_kind')}>
        {(['site', 'register', 'record'] as const).map((k) => (
          <label key={k} className="flex items-center gap-1"><input type="radio" name="link-kind" checked={kind === k} onChange={() => setKind(k)} data-testid={`link-kind-${k}`} />{t(`messages.link_${k}`)}</label>
        ))}
      </div>
      {kind === 'site' && (
        <div>
          <input className="input mt-1" data-testid="link-site-search" placeholder={t('messages.link_site_search')} value={q} onChange={(e) => setQ(e.target.value)} />
          {q.trim().length >= 1 && (
            <ul className="card mt-1 max-h-40 overflow-y-auto">
              {siteItems.length === 0 && <li className="p-2 text-sm text-mute">{t('picker.none')}</li>}
              {siteItems.slice(0, 20).map((s) => (
                <li key={s.id}>
                  <button type="button" className="flex w-full justify-between px-2 py-1.5 text-start text-sm hover:bg-hover" data-testid={`link-site-${s.id}`}
                    onClick={() => { onAdd({ kind: 'site', site_id: s.id }); onClose(); }}>
                    <span className="mono">{s.site_code}</span><span className="truncate">{s.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {kind !== 'site' && (
        <label className="block text-sm font-semibold">{t('messages.link_register')}
          <Select className="input mt-1 font-normal" data-testid="link-register" value={reg} onChange={(e) => setReg(e.target.value)}>
            <option value="">{t('messages.choose_register')}</option>
            {(defs.data ?? []).map((d) => <option key={d.register_key} value={d.register_key} data-testid={`link-reg-${d.register_key}`}>{d.name_en} ({d.register_key})</option>)}
          </Select>
        </label>
      )}
      {kind === 'record' && (
        <label className="block text-sm font-semibold">{t('messages.link_record')}
          <input className="input mt-1 font-normal" data-testid="link-entity" value={entity} onChange={(e) => setEntity(e.target.value)} placeholder={t('messages.link_record_hint')} />
        </label>
      )}
    </FormDialog>
  );
}

/** MSG-1 GAP-1: the extensions a voice note can be saved as, in the order the browser prefers them. */
const VOICE_TYPES: { mime: string; ext: string }[] = [
  { mime: 'audio/webm;codecs=opus', ext: 'webm' }, { mime: 'audio/webm', ext: 'webm' }, { mime: 'audio/ogg;codecs=opus', ext: 'ogg' },
  { mime: 'audio/mp4', ext: 'm4a' },
];
const VOICE_MAX_SECONDS = 300;
const AUDIO_EXTS = ['webm', 'ogg', 'm4a', 'mp3', 'wav'];

/** The microphone button: shows only when the browser can record and an audio type is on the Messaging "allowed file types" list. */
function VoiceRecorder({ onRecorded, testid, allowed, disabled }: { onRecorded: (f: File) => void; testid: string; allowed: string[]; disabled: boolean }) {
  const { t } = useTranslation();
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const [secs, setSecs] = useState(0);
  const [err, setErr] = useState(false);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const canRecord = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
  const pick = canRecord ? VOICE_TYPES.find((v) => allowed.includes(v.ext) && (typeof MediaRecorder.isTypeSupported !== 'function' || MediaRecorder.isTypeSupported(v.mime))) : undefined;
  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);
  if (!pick) return null;
  const stop = () => { rec?.stop(); };
  const start = async () => {
    setErr(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream, { mimeType: pick.mime });
      chunks.current = [];
      r.ondataavailable = (e) => { if (e.data.size > 0) chunks.current.push(e.data); };
      r.onstop = () => {
        stream.getTracks().forEach((x) => x.stop());
        if (timer.current) clearInterval(timer.current);
        setRec(null);
        const blob = new Blob(chunks.current, { type: pick.mime.split(';')[0] });
        if (blob.size > 0) onRecorded(new File([blob], `voice-${Date.now()}.${pick.ext}`, { type: blob.type }));
      };
      r.start();
      setRec(r);
      setSecs(0);
      timer.current = setInterval(() => setSecs((n) => { if (n + 1 >= VOICE_MAX_SECONDS) r.stop(); return n + 1; }), 1000);
    } catch { setErr(true); }
  };
  return (
    <>
      {rec ? (
        <button type="button" className="btn gap-1 text-lateInk" data-testid={`${testid}-voice-stop`} onClick={stop}>
          <Square size={14} />{t('messages.voice_stop')} <span className="mono text-xs" data-testid={`${testid}-voice-time`}>{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')}</span>
        </button>
      ) : (
        <button type="button" className="btn gap-1" data-testid={`${testid}-voice`} disabled={disabled} onClick={() => void start()}>
          <Mic size={14} />{t('messages.voice')}
        </button>
      )}
      {err && <span role="alert" className="text-sm text-lateInk" data-testid={`${testid}-voice-error`}>{t('messages.voice_denied')}</span>}
    </>
  );
}

/** FT-10 (from #3088, the mentions source of truth): the `@` suggestion for the one other person of a 1:1 thread (or the chosen recipient). The server resolves the @1234 tokens at send. */
function MentionSuggest({ text, other, onPick }: { text: string; other: { id: string; display_name: string; employee_id?: string | null } | undefined; onPick: (next: string) => void }) {
  const q = mentionQuery(text);
  if (q === null || !other?.employee_id || !other.employee_id.startsWith(q)) return null;
  return (
    <button type="button" className="btn px-2 py-1 text-xs" data-testid="mention-suggest" onClick={() => onPick(insertMention(text, other.employee_id!))}>
      {other.display_name} (@{other.employee_id})
    </button>
  );
}

/** FT-10: the body with @1234 mention tokens as chips; still plain text, nothing rendered as HTML. */
function MentionBody({ body, targets, testid }: { body: string; targets: MentionTarget[]; testid: string }) {
  // #3088 @1234 tokens draw as chips, and a legacy plain "@Display Name" of a known target still draws its own chip.
  const segs: { text: string; target?: MentionTarget; token?: boolean }[] = splitTokenMentions(body).flatMap((p) => (p.token ? [{ text: p.text, token: true }] : splitNameMentions(p.text, targets)));
  if (!segs.some((s) => s.token || s.target)) return <div className="whitespace-pre-wrap break-words" dir="auto" data-testid={testid}>{body}</div>;
  return (
    <div className="whitespace-pre-wrap break-words" dir="auto" data-testid={testid}>
      {segs.map((s, i) => s.token
        ? <span key={i} className="chip mono mx-0.5 bg-openBg text-openInk" data-testid="mention-token">{s.text}</span>
        : s.target
          ? <span key={i} className="chip bg-openBg text-openInk" dir="auto" data-testid={`${testid}-mention-${s.target.employee_id ?? s.target.id}`}>{s.text}</span>
          : <span key={i}>{s.text}</span>)}
    </div>
  );
}

/** CON-1: a textarea that suggests people after "@" - by display name OR employee id - and inserts the #3088 @1234 token of the pick. Unknown names simply stay plain text. */
function MentionTextarea({ value, onChange, targets, testid, id, placeholder, maxLength, className, onKeyDown }: {
  value: string; onChange: (v: string) => void; targets: MentionTarget[]; testid: string;
  id?: string; placeholder?: string; maxLength?: number; className?: string; onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const [closed, setClosed] = useState(false);
  const q = mentionQueryAt(value, caret);
  const hits = q && !closed ? matchMentions(targets, q.query) : [];
  const pick = (h: MentionTarget) => {
    const next = applyMention(value, caret, h.employee_id ?? h.display_name); // the token wins; a name only when the person has no employee id
    if (!next) return;
    onChange(next.value);
    setCaret(next.caret);
    requestAnimationFrame(() => { ref.current?.focus(); ref.current?.setSelectionRange(next.caret, next.caret); });
  };
  return (
    <div className="relative">
      <textarea ref={ref} id={id} data-testid={testid} className={className} maxLength={maxLength} placeholder={placeholder} value={value}
        onChange={(e) => { onChange(e.target.value); setCaret(e.target.selectionStart ?? e.target.value.length); setClosed(false); }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
        onKeyDown={(e) => { if (e.key === 'Escape' && hits.length > 0) { e.preventDefault(); e.stopPropagation(); setClosed(true); return; } onKeyDown?.(e); }} />
      {hits.length > 0 && (
        <ul className="card absolute z-10 mt-1 max-h-48 w-full overflow-y-auto" data-testid={`${testid}-mentions`} aria-label={t('messages.mentions')}>
          {hits.map((h) => (
            <li key={h.id}>
              <button type="button" className="block w-full border-b border-line p-2 text-start text-sm hover:bg-hover" data-testid={`${testid}-mention-${h.employee_id ?? h.id}`}
                onMouseDown={(e) => { e.preventDefault(); pick(h); }}>
                <span dir="auto">{h.display_name}</span> <IdChip id={h.employee_id} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** M1: attachments and record links of the message being written. */
function ComposerExtras({ extras, setExtras, testid, features }: {
  extras: { files: { id: string; name: string }[]; links: MessageLinkInput[] };
  setExtras: (e: { files: { id: string; name: string }[]; links: MessageLinkInput[] }) => void;
  testid: string;
  features?: MessagingFeaturesState;
}) {
  const { t } = useTranslation();
  const upload = useUploadAttachment();
  const [linking, setLinking] = useState(false);
  const maxAtt = features?.max_attachments_per_message ?? 5;
  const maxLinks = features?.max_record_links ?? 5;
  const maxMb = features?.max_attachment_size_mb ?? 25;
  return (
    <div className="mt-2 space-y-1" data-testid={`${testid}-extras`}>
      <div className="flex flex-wrap items-center gap-1">
        {extras.files.map((f) => (
          <span key={f.id} className="chip gap-1 bg-card2" data-testid={`${testid}-file-${f.id}`}>
            <Paperclip size={12} /><span className="max-w-32 truncate">{f.name}</span>
            <button type="button" aria-label={t('common.remove')} onClick={() => setExtras({ ...extras, files: extras.files.filter((x) => x.id !== f.id) })}><X size={12} /></button>
          </span>
        ))}
        {extras.links.map((l, i) => (
          <span key={i} className="chip gap-1 bg-openBg text-openInk" data-testid={`${testid}-pending-link-${i}`}>
            <Link2 size={12} /><span className="mono text-xs">{l.kind === 'site' ? t('messages.link_site') : l.entity_id ?? l.register_key}</span>
            <button type="button" aria-label={t('common.remove')} onClick={() => setExtras({ ...extras, links: extras.links.filter((_, j) => j !== i) })}><X size={12} /></button>
          </span>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <label className={`btn gap-1 ${extras.files.length >= maxAtt || upload.isPending ? 'pointer-events-none opacity-50' : ''}`} data-testid={`${testid}-attach`}>
          <Paperclip size={14} />{upload.isPending ? t('common.loading') : t('messages.attach')}
          <input type="file" className="hidden" data-testid={`${testid}-attach-input`} disabled={extras.files.length >= maxAtt || upload.isPending}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              upload.mutate(f, { onSuccess: (a) => setExtras({ ...extras, files: [...extras.files, { id: a.id, name: a.original_name }] }) });
            }} />
        </label>
        <VoiceRecorder testid={testid} allowed={features?.allowed_attachment_types ?? []} disabled={extras.files.length >= maxAtt || upload.isPending}
          onRecorded={(f) => upload.mutate(f, { onSuccess: (a) => setExtras({ ...extras, files: [...extras.files, { id: a.id, name: a.original_name }] }) })} />
        {(features?.allow_record_links ?? true) && (
          <button type="button" className="btn gap-1" data-testid={`${testid}-add-link`} disabled={extras.links.length >= maxLinks} onClick={() => setLinking(true)}>
            <Link2 size={14} />{t('messages.link_add')}
          </button>
        )}
      </div>
      <p className="text-xs text-mute" data-testid={`${testid}-attach-limits`}>{t('messages.attach_limits', { count: maxAtt, mb: maxMb })}</p>
      {upload.isError && <p role="alert" className="text-sm text-lateInk" data-testid={`${testid}-attach-error`}>{errText(upload.error, t)}</p>}
      {linking && <RecordLinkDialog onClose={() => setLinking(false)} onAdd={(l) => { setExtras({ ...extras, links: [...extras.links, l] }); setLinking(false); }} />}
    </div>
  );
}

function ThreadRow({ th, active, pinsOn }: { th: E2eMessageThreadSummary; active: boolean; pinsOn: boolean }) {
  const { t, i18n } = useTranslation();
  const pinThread = usePinThread();
  const presOn = usePresenceFeatures().data?.enabled === true; // 8072: the dot on the direct partner
  return (
    <li className="flex items-stretch border-b border-line">
      <Link to={`/connect/chat/${th.id}`} data-testid={`thread-${th.id}`} aria-current={active ? 'true' : undefined} data-unread={th.unread ? 'true' : 'false'}
        className={`block min-w-0 flex-1 p-3 hover:bg-hover ${active ? 'border-s-2 border-s-accent bg-sideOn' : ''}`}>
        <div className="flex items-center gap-2">
          {th.unread && <span data-testid={`thread-unread-${th.id}`} className="h-2 w-2 shrink-0 rounded-full bg-accent"><span className="sr-only">{t('messages.unread')}</span></span>}
          <span className={`min-w-0 flex-1 truncate ${th.unread ? 'font-bold' : 'font-semibold'}`} dir="auto" data-testid={`thread-subject-${th.id}`}>{th.subject}</span>
          {th.is_external && <Globe size={12} className="shrink-0 text-accent" aria-hidden data-testid={`thread-external-${th.id}`} />}
          {th.pinned && <Pin size={12} className="shrink-0 text-accent" aria-hidden data-testid={`thread-pinned-${th.id}`} />}
          {th.e2e && <Lock size={12} aria-hidden data-testid={`thread-e2e-${th.id}`} title={t('e2e.badge')} className="shrink-0" />}
          <span className="shrink-0 text-xs text-mute">{fmtDateTime(th.last_message_at, i18n.language)}</span>
        </div>
        <div className="mt-0.5 flex items-center gap-1 text-sm text-mute">
          {th.kind === 'channel'
            ? <span className="flex min-w-0 items-center gap-1" data-testid={`thread-kind-${th.id}`}><Hash size={12} aria-hidden /><span className="truncate">{t('channels.members_count', { count: th.member_count ?? 0 })}</span>{th.archived && <span className="shrink-0 rounded bg-waitBg px-1 text-xs text-waitInk" data-testid={`thread-archived-${th.id}`}>{t('channels.archived')}</span>}</span>
            : <><PresenceDot show={presOn} presence={th.other.presence} /><span className="truncate">{th.other.display_name}</span><IdChip id={th.other.employee_id} /></>}
        </div>
        {th.last_deleted
          ? <p className="mt-0.5 truncate text-sm italic text-mute" data-testid={`thread-deleted-${th.id}`}>{t('messages.deleted')}</p>
          : th.draft
            ? <p className="mt-0.5 truncate text-sm text-mute" dir="auto" data-testid={`thread-draft-${th.id}`}><span className="font-semibold text-accent">{t('messages.draft_mark')}</span> {th.draft.body}</p>
            : th.last_message_preview && <p className="mt-0.5 truncate text-sm text-mute" dir="auto" data-testid={`thread-preview-${th.id}`}>{th.last_message_preview}</p>}
      </Link>
      {pinsOn && (
        <button type="button" className="shrink-0 px-2 text-mute hover:bg-hover hover:text-ink" data-testid={`thread-pin-${th.id}`} aria-pressed={th.pinned === true}
          aria-label={t(th.pinned ? 'pins.unpin_thread' : 'pins.pin_thread')} title={t(th.pinned ? 'pins.unpin_thread' : 'pins.pin_thread')}
          onClick={() => pinThread.mutate({ id: th.id, on: th.pinned !== true })}>
          {th.pinned ? <PinOff size={14} aria-hidden /> : <Pin size={14} aria-hidden />}
        </button>
      )}
    </li>
  );
}

/** M1: forward a message to another person (the direct thread is found or started by the server). */
function ForwardDialog({ messageId, onClose, onDone }: { messageId: string; onClose: () => void; onDone: (id: string) => void }) {
  const { t, t } = useTranslation();
  const fwd = useForwardMessage();
  const [picked, setPicked] = useState<UserPickerItem[]>([]);
  return (
    <FormDialog open onClose={onClose} testid="forward-dialog" withReason={false} title={t('messages.forward')} submitLabel={t('messages.forward_send')}
      busy={fwd.isPending} disabled={!picked[0]} error={fwd.isError ? errText(fwd.error, t) : null}
      onSubmit={() => fwd.mutate({ id: messageId, to_user_id: picked[0]!.id }, { onSuccess: (th) => { onClose(); onDone(th.id); } })}>
      <span className="text-sm font-semibold">{t('messages.to')}</span>
      <PeoplePicker id="forward-picker" single value={picked} onChange={setPicked} />
    </FormDialog>
  );
}

function Bubble({ m, testid, label, decrypted, meId, threadId, features, targets, onForwarded, seenAt, cthFlow, onThreadOpen }: {
  m: MessageItem & { e2e: boolean; key_version: number | null }; testid: string; label?: string; decrypted?: string | null; meId: string; threadId: string; features?: MessagingFeaturesState; targets: MentionTarget[]; onForwarded: (id: string) => void; seenAt?: string;
  cthFlow?: boolean; onThreadOpen?: (rootId: string, threadId: string | null) => void;
}) {
  const { t, i18n } = useTranslation();
  // An encrypted message never renders its ciphertext: the clear text comes from this device's keys, or a locked
  // placeholder when the key is not here (a new device, or a member added after the message was sent).
  const body = m.e2e ? decrypted ?? null : m.body;
  const edit = useEditMessage(threadId);
  const del = useDeleteMessage(threadId);
  const propose = useProposeTask(threadId);
  const [proposing, setProposing] = useState(false);
  const [proposalTitle, setProposalTitle] = useState('');
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(m.body);
  const [forwarding, setForwarding] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const reactFx = useReactionsFeatures();
  const react = useReactToMessage(threadId);
  const unreact = useRemoveReaction(threadId);
  const pinsFx = usePinsFeatures();
  const lpFx = useLinkPreviewFeatures();
  const pin = usePinMessage(threadId);
  const [picking, setPicking] = useState(false);
  const own = m.author.id === meId;
  const [openedAt] = useState(() => Date.now()); // when the bubble was drawn: a window that ends meanwhile closes on the next load
  const ageMin = (openedAt - new Date(m.created_at).getTime()) / 60000;
  const canEdit = own && !m.deleted && features?.enabled === true && features.allow_edit !== false && ageMin <= (features.edit_window_minutes ?? 15);
  const canDelete = own && !m.deleted && features?.enabled === true && features.allow_delete !== false && ageMin <= (features.delete_window_minutes ?? 60);
  const canForward = !m.deleted && features?.enabled === true && features.allow_forward !== false;
  const canReact = !m.deleted && reactFx.data?.enabled === true;
  const canPin = !m.deleted && pinsFx.data?.enabled === true;
  // 8071: the flow of a top channel - the reply-in-thread action and the thread mark. Off-switch hides both.
  const cthFx = useChannelThreadsFeatures();
  const cthMark = m.thread_mark ?? null;
  const canThread = cthFlow === true && cthFx.data?.enabled === true && !m.deleted && !m.system_kind;
  const err = edit.isError ? edit.error : del.isError ? del.error : null;
  // 8069: a pin/unpin system line is content-free; it renders as a small centered note, never as a bubble.
  if (m.system_kind) {
    return (
      <p className="flex items-center justify-center gap-1 text-center text-xs text-mute" data-testid={`${testid}-system`} data-mid={m.id}>
        <Pin size={10} aria-hidden />
        <PersonTag name={m.author.display_name} employeeId={m.author.employee_id} />
        <span>{t(m.system_kind === 'pin' ? 'pins.sys_pin' : 'pins.sys_unpin')}</span>
        <span className="text-mute">· {fmtDateTime(m.created_at, i18n.language)}</span>
      </p>
    );
  }
  return (
    <article data-testid={testid} data-mid={m.id} className="card p-3">
      <header className="mb-1 flex flex-wrap items-center gap-2 text-sm">
        <PersonTag name={m.author.display_name} employeeId={m.author.employee_id} />
        <span className="text-xs text-mute">{fmtDateTime(m.created_at, i18n.language)}</span>
        {m.edited_at && !m.deleted && <span className="text-xs italic text-mute" data-testid={`${testid}-edited`}>{t('messages.edited')}</span>}
        {m.forwarded_from && <span className="chip bg-card2 text-mute" data-testid={`${testid}-forwarded`}><Forward size={10} />{t('messages.forwarded')}</span>}
        {m.pinned && !m.deleted && <span className="chip bg-openBg text-openInk" data-testid={`${testid}-pinned`}><Pin size={10} aria-hidden />{t('pins.pinned_badge')}</span>}
        {label && <span className="chip bg-openBg text-openInk">{label}</span>}
        <span className="ms-auto flex gap-1">
          {canEdit && <button type="button" className="btn px-1.5 py-0.5" data-testid={`${testid}-edit`} aria-label={t('messages.edit')} onClick={() => { setEditing(true); setText(m.body); }}><Pencil size={12} /></button>}
          {canDelete && <button type="button" className="btn px-1.5 py-0.5" data-testid={`${testid}-delete`} aria-label={t('messages.delete')} onClick={() => setConfirming(true)}><Trash2 size={12} /></button>}
          {canForward && <button type="button" className="btn px-1.5 py-0.5" data-testid={`${testid}-forward`} aria-label={t('messages.forward')} onClick={() => setForwarding(true)}><Forward size={12} /></button>}
          {canPin && <button type="button" className="btn px-1.5 py-0.5" data-testid={`${testid}-pin`} aria-label={t(m.pinned ? 'pins.unpin_message' : 'pins.pin_message')} aria-pressed={m.pinned === true}
            disabled={pin.isPending} onClick={() => pin.mutate({ id: m.id, on: m.pinned !== true })}>{m.pinned ? <PinOff size={12} /> : <Pin size={12} />}</button>}
          {canThread && <button type="button" className="btn px-1.5 py-0.5" data-testid={`${testid}-thread`} aria-label={t(cthMark ? 'cth.open_thread' : 'cth.start_thread')} title={t(cthMark ? 'cth.open_thread' : 'cth.start_thread')}
            onClick={() => onThreadOpen?.(m.id, cthMark?.thread_id ?? null)}><MessagesSquare size={12} /></button>}
          {!m.deleted && <button type="button" className="btn px-1.5 py-0.5" data-testid={`${testid}-propose-task`} aria-label={t('messages.propose_task')} onClick={() => { setProposing(true); setProposalTitle(m.body.trim().slice(0, 200)); }}><ListPlus size={12} /></button>}
        </span>
      </header>
      {m.deleted ? (
        <p className="text-sm italic text-mute" data-testid={`${testid}-tombstone`}>{t('messages.deleted')}</p>
      ) : editing ? (
        <div>
          <textarea className="input min-h-20" data-testid={`${testid}-edit-body`} maxLength={BODY_MAX} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="mt-1 flex justify-end gap-2">
            <button type="button" className="btn" data-testid={`${testid}-edit-cancel`} onClick={() => setEditing(false)}>{t('common.cancel')}</button>
            <button type="button" className="btn btn-accent" data-testid={`${testid}-edit-save`} disabled={!text.trim() || edit.isPending}
              onClick={() => edit.mutate({ id: m.id, body: text.trim() }, { onSuccess: () => setEditing(false) })}>{t('common.save')}</button>
          </div>
        </div>
      ) : (
        body === null ? <span className="flex items-center gap-1 text-mute" data-testid={`${testid}-body`}><Lock size={14} aria-hidden />{t('e2e.locked')}</span> : <MentionBody body={body} targets={targets} testid={`${testid}-body`} />
      )}
      {(err || pin.isError) && <p role="alert" className="mt-1 text-sm text-lateInk" data-testid={`${testid}-error`}>{errText((err ?? pin.error)!, t)}</p>}
      {!m.deleted && <AttachmentChips atts={m.attachments ?? []} testid={testid} />}
      {!m.deleted && (m.attachments?.length ?? 0) > 0 && (
        <ul className="mt-2 space-y-1" data-testid={`${testid}-chat-attachments`}>
          {m.attachments!.map((a) => (
            <li key={a.id}><button type="button" className="btn px-2 py-1 text-xs" data-testid={`attachment-${a.id}`} aria-label={t('messages.download', { name: a.original_name })} onClick={() => { if (threadId) void downloadChatAttachment(threadId, a).catch((err: unknown) => { console.warn('[p1] Messages.tsx operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; }); }}><Paperclip size={14} aria-hidden />{a.original_name} <span className="text-mute">({Math.round(a.size_bytes / 1024)} KB)</span></button></li>
          ))}
        </ul>
      )}
      <LinkChips links={m.links ?? []} testid={testid} />
      {!m.deleted && lpFx.data?.enabled === true && (m.link_previews?.length ?? 0) > 0 && (
        <LinkPreviewCards cards={m.link_previews!} threadId={threadId} messageId={m.id} meId={meId} own={own} testid={testid} />
      )}
      {!m.deleted && (m.reactions?.length ?? 0) > 0 && (
        <div className="mt-1 flex flex-wrap gap-1" data-testid={`${testid}-reactions`}>
          {m.reactions!.map((r) => (
            <button key={r.emoji} type="button" aria-pressed={r.mine}
              className={`chip gap-1 hover:bg-hover ${r.mine ? 'bg-openBg text-openInk' : 'bg-card2 text-ink'}`}
              data-testid={`${testid}-reaction-${r.emoji}`}
              title={r.users.map((u) => u.display_name).join(', ')}
              onClick={() => (r.mine ? unreact.mutate({ id: m.id }) : react.mutate({ id: m.id, emoji: r.emoji }))}>
              <span aria-hidden>{r.emoji}</span><span className="text-xs">{r.count}</span>
            </button>
          ))}
        </div>
      )}
      {cthFlow === true && cthFx.data?.enabled === true && cthFx.data?.show_reply_marks_in_flow === true && cthMark && (
        <button type="button" className="mt-1 flex items-center gap-2 rounded-md border border-line bg-card2 px-2 py-1 text-xs hover:bg-hover" data-testid={`${testid}-thread-mark`}
          onClick={() => onThreadOpen?.(m.id, cthMark.thread_id)}>
          <span className="flex -space-x-1" aria-hidden>
            {cthMark.repliers.map((u) => <span key={u.id} className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-accent text-[9px] font-bold text-white ring-1 ring-card">{(u.display_name || '?').trim().slice(0, 1)}</span>)}
          </span>
          <span className="font-semibold" data-testid={`${testid}-thread-mark-count`}>{t('cth.replies', { count: cthMark.reply_count })}</span>
          <span className="text-mute">{cthMark.repliers.map((u) => u.display_name).join(', ')} · {fmtDateTime(cthMark.last_reply_at, i18n.language)}</span>
        </button>
      )}
      {canReact && (
        <div className="relative mt-1">
          <button type="button" className="btn px-1.5 py-0.5" data-testid={`${testid}-react`} aria-label={t('messages.react')} aria-expanded={picking} onClick={() => setPicking((v) => !v)}><SmilePlus size={12} /></button>
          {picking && (
            <div role="menu" className="absolute z-10 mt-1 flex gap-1 rounded-md border border-line bg-card p-1 shadow-lg" data-testid={`${testid}-react-picker`}>
              {(reactFx.data?.allowed_emojis ?? []).map((e) => (
                <button key={e} type="button" role="menuitem" className="rounded px-1.5 py-1 hover:bg-hover" data-testid={`${testid}-react-${e}`}
                  onClick={() => { setPicking(false); if (m.reactions?.some((r) => r.mine && r.emoji === e)) unreact.mutate({ id: m.id }); else react.mutate({ id: m.id, emoji: e }); }}>{e}</button>
              ))}
            </div>
          )}
        </div>
      )}
      {confirming && (
        <div className="mt-2 flex items-center gap-2 rounded-md bg-lateBg p-2 text-sm" data-testid={`${testid}-confirm`}>
          <span>{t('messages.delete_confirm')}</span>
          <button type="button" className="btn" onClick={() => setConfirming(false)} data-testid={`${testid}-confirm-no`}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-accent" data-testid={`${testid}-confirm-yes`} disabled={del.isPending}
            onClick={() => del.mutate({ id: m.id }, { onSettled: () => setConfirming(false) })}>{t('messages.delete')}</button>
        </div>
      )}
      {seenAt && <p className="mt-1 text-end text-xs text-mute" data-testid="thread-seen">{t('messages.seen', { when: fmtTime(seenAt, i18n.language) })}</p>}
      {forwarding && <ForwardDialog messageId={m.id} onClose={() => setForwarding(false)} onDone={onForwarded} />}
      {proposing && (
        <div className="mt-2 space-y-1 rounded-md border border-line p-2" data-testid={`${testid}-propose-dialog`}>
          <label className="block text-xs font-semibold">{t('messages.propose_task_title')}
            <input className="input mt-1 w-full font-normal" data-testid={`${testid}-propose-title`} maxLength={200} value={proposalTitle} onChange={(e) => setProposalTitle(e.target.value)} /></label>
          {propose.isError && <p role="alert" className="text-xs text-lateInk" data-testid={`${testid}-propose-error`}>{errText(propose.error, t)}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn px-2 py-0.5 text-xs" data-testid={`${testid}-propose-cancel`} onClick={() => setProposing(false)}>{t('common.cancel')}</button>
            <button type="button" className="btn btn-accent px-2 py-0.5 text-xs" data-testid={`${testid}-propose-save`} disabled={!proposalTitle.trim() || propose.isPending}
              onClick={() => propose.mutate({ id: m.id, title: proposalTitle.trim() }, { onSuccess: () => setProposing(false) })}>{t('messages.propose_task_save')}</button>
          </div>
        </div>
      )}
    </article>
  );
}

/** M2 (2110): the channel header - members, add/remove (channel admin), rename, archive, mute and leave. Server doors enforce the rights; a refusal shows inline. */
function ChannelBar({ th, meId }: { th: MessageThread; meId: string }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const fx = useChannelsFeatures();
  const add = useChannelAddMember(th.id);
  const rem = useChannelRemoveMember(th.id);
  const rename = useRenameChannel(th.id);
  const archive = useArchiveChannel(th.id);
  const prefs = useSetThreadPrefs(th.id);
  const leave = useLeaveChannel();
  const [showMembers, setShowMembers] = useState(false);
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<UserPickerItem[]>([]);
  const [renaming, setRenaming] = useState(false);
  const [subject, setSubject] = useState(th.subject);
  const err = add.error ?? rem.error ?? rename.error ?? archive.error ?? leave.error ?? prefs.error;
  return (
    <div className="card space-y-2 p-3" data-testid="channel-bar">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1 rounded bg-sideOn px-2 py-0.5 text-xs font-semibold" data-testid="channel-badge"><Hash size={12} aria-hidden />{t('channels.badge')}</span>
        {th.is_external && <span className="flex items-center gap-1 rounded bg-accentSoft px-2 py-0.5 text-xs font-semibold text-accent" data-testid="channel-external"><Globe size={12} aria-hidden />{t('ext.badge')}</span>}
        {th.archived && <span className="rounded bg-waitBg px-2 py-0.5 text-xs font-semibold text-waitInk" data-testid="channel-archived">{t('channels.archived')}</span>}
        <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="channel-members" onClick={() => setShowMembers((v) => !v)}>
          <Users size={12} aria-hidden />{t('channels.members_count', { count: th.participants.length })}</button>
        <span className="ms-auto flex flex-wrap items-center gap-1">
          <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="channel-mute" aria-pressed={th.muted}
            onClick={() => prefs.mutate({ muted: !th.muted })} title={t(th.muted ? 'channels.unmute' : 'channels.mute')}>
            <BellOff size={12} aria-hidden />{t(th.muted ? 'channels.unmute' : 'channels.mute')}</button>
          {fx.data?.allow_rename !== false && !th.archived && (
            <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="channel-rename" onClick={() => { setSubject(th.subject); setRenaming(true); }}>
              <Pencil size={12} aria-hidden />{t('channels.rename')}</button>)}
          {fx.data?.allow_archive !== false && (
            <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="channel-archive" onClick={() => archive.mutate({ archived: !th.archived })}>
              {th.archived ? <ArchiveRestore size={12} aria-hidden /> : <Archive size={12} aria-hidden />}{t(th.archived ? 'channels.unarchive' : 'channels.archive')}</button>)}
          <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="channel-leave"
            onClick={() => leave.mutate(th.id, { onSuccess: () => nav('/connect/chat') })}>
            <LogOut size={12} className="rtl:-scale-x-100" aria-hidden />{t('channels.leave')}</button>
        </span>
      </div>
      {th.is_external && <p className="rounded bg-accentSoft px-2 py-1 text-xs text-accent" data-testid="channel-external-note">{t('ext.banner')}</p>}
      {showMembers && (
        <div className="rounded border border-line p-2" data-testid="channel-member-list">
          <ul className="space-y-1">
            {th.participants.map((p) => (
              <li key={p.id} className="flex items-center gap-2 text-sm" data-testid={`channel-member-${p.id}`}>
                <PersonTag name={p.display_name} employeeId={p.employee_id} />
                {p.id === th.original.author.id && <span className="rounded bg-sideOn px-1 text-xs text-mute">{t('channels.creator')}</span>}
                {!th.archived && !(th.is_external && meId !== th.original.author.id) && p.id !== th.original.author.id && p.id !== meId && (
                  <button type="button" className="btn ms-auto px-1.5 py-0.5 text-xs" data-testid={`channel-remove-${p.id}`}
                    onClick={() => rem.mutate(p.id)}><UserMinus size={12} aria-hidden />{t('channels.remove')}</button>)}
              </li>))}
          </ul>
          {th.is_external && <ExternalGuestsPanel th={th} meId={meId} />}
          {!th.archived && !(th.is_external && meId !== th.original.author.id) && (adding ? (
            <div className="mt-2 flex items-end gap-2">
              <div className="flex-1"><PeoplePicker id="channel-add-picker" single value={picked} onChange={setPicked} /></div>
              <button type="button" className="btn btn-accent px-2 py-1 text-xs" data-testid="channel-add-submit" disabled={!picked[0] || add.isPending}
                onClick={() => add.mutate({ user_id: picked[0]!.id }, { onSuccess: () => { setPicked([]); setAdding(false); } })}>{t('channels.add')}</button>
            </div>
          ) : (
            <button type="button" className="btn mt-2 px-2 py-0.5 text-xs" data-testid="channel-add" onClick={() => setAdding(true)}>
              <UserPlus size={12} aria-hidden />{t('channels.add')}</button>
          ))}
        </div>
      )}
      {renaming && (
        <FormDialog open onClose={() => setRenaming(false)} testid="channel-rename-dialog" withReason={false} title={t('channels.rename')} submitLabel={t('common.save')}
          busy={rename.isPending} disabled={!subject.trim() || subject.trim() === th.subject} error={rename.isError ? errText(rename.error, t) : null}
          onSubmit={() => rename.mutate({ subject: subject.trim() }, { onSuccess: () => setRenaming(false) })}>
          <label className="block text-sm font-semibold">{t('messages.subject')}
            <input className="input mt-1 font-normal" data-testid="channel-rename-subject" maxLength={SUBJECT_MAX} value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
        </FormDialog>
      )}
      {err && <p role="alert" className="text-sm text-lateInk" data-testid="channel-error">{errText(err, t)}</p>}
    </div>
  );
}

/** M2 (2110): start a channel - at least two other people, a subject and the first message. */
function NewChannelDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const features = useMessageFeatures();
  const start = useStartChannel();
  const extFx = useExternalFeatures();
  const [external, setExternal] = useState(false);
  const [picked, setPicked] = useState<UserPickerItem[]>([]);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [extras, setExtras] = useState<{ files: { id: string; name: string }[]; links: MessageLinkInput[] }>({ files: [], links: [] });
  const open = features.data?.enabled === true;
  return (
    <FormDialog open onClose={onClose} testid="new-channel" withReason={false} title={t('channels.new')} submitLabel={t('channels.create')} busy={start.isPending}
      disabled={picked.length < 2 || !subject.trim() || !body.trim()} error={start.isError ? errText(start.error, t) : null}
      onSubmit={() => {
        const ex: MessageExtras = open ? { attachment_ids: extras.files.map((f) => f.id), links: extras.links } : {};
        start.mutate({ member_ids: picked.map((p) => p.id), subject: subject.trim(), body, ...(external ? { external: true } : {}), ...ex }, { onSuccess: (th) => { onClose(); nav(`/connect/chat/${th.id}`); } });
      }}>
      <div><span className="text-sm font-semibold">{t('channels.members')}</span><PeoplePicker id="new-channel-picker" value={picked} onChange={setPicked} />
        <span className="text-xs text-mute" data-testid="new-channel-hint">{t('channels.new_hint')}</span></div>
      <label className="block text-sm font-semibold">{t('messages.subject')}<input className="input mt-1 font-normal" data-testid="new-channel-subject" maxLength={SUBJECT_MAX} value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
      <label className="block text-sm font-semibold">{t('messages.body')}<textarea className="input mt-1 min-h-28 font-normal" data-testid="new-channel-body" maxLength={BODY_MAX} value={body} onChange={(e) => setBody(e.target.value)} /></label>
      {open && <ComposerExtras extras={extras} setExtras={setExtras} testid="new-channel" features={features.data} />}
      {extFx.data?.enabled === true && (
        <label aria-label={t('ext.create')} className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" data-testid="new-channel-external" checked={external} onChange={(e) => setExternal(e.target.checked)} />
          <span><span className="font-semibold">{t('ext.create')}</span><span className="block text-xs text-mute">{t('ext.create_note')}</span></span>
        </label>)}
    </FormDialog>
  );
}

/** 8078: the guests section of an external channel's members tab: guests with their state, the open invites, and the
 * invite / revoke / remove actions for a qualified inviter. The door enforces the right; a refusal shows inline. */
function ExternalGuestsPanel({ th, meId }: { th: MessageThread; meId: string }) {
  const { t } = useTranslation();
  const q = useExternalGuests(th.id);
  const invite = useInviteExternal(th.id);
  const revoke = useRevokeExternalInvite(th.id);
  const remove = useRemoveExternalGuest(th.id);
  const [email, setEmail] = useState('');
  const guests = q.data?.guests ?? [];
  const invites = q.data?.invites;
  const admin = invites !== undefined && invites !== null;
  const err = invite.error ?? revoke.error ?? remove.error ?? (q.isError ? q.error : null);
  return (
    <div className="mt-2 rounded border border-line p-2" data-testid="external-guests">
      <h3 className="flex items-center gap-1 text-xs font-semibold text-mute"><Globe size={12} aria-hidden />{t('ext.guests_title')}</h3>
      {guests.length === 0 && <p className="mt-1 text-xs text-mute" data-testid="external-guests-empty">{t('ext.guests_empty')}</p>}
      <ul className="mt-1 space-y-1">
        {guests.map((g) => (
          <li key={g.user_id} className="flex items-center gap-2 text-sm" data-testid={`external-guest-${g.user_id}`}>
            <Globe size={12} className="text-accent" aria-hidden />
            <span className="truncate">{g.display_name}</span>
            <span className="truncate text-xs text-mute" dir="ltr">{g.email}</span>
            {g.left && <span className="rounded bg-waitBg px-1 text-xs text-waitInk" data-testid={`external-guest-left-${g.user_id}`}>{t('ext.guest_left')}</span>}
            {admin && !g.left && g.user_id !== meId && (
              <button type="button" className="btn ms-auto px-1.5 py-0.5 text-xs" data-testid={`external-guest-remove-${g.user_id}`}
                onClick={() => remove.mutate({ userId: g.user_id })}><UserMinus size={12} aria-hidden />{t('ext.guest_remove')}</button>)}
          </li>))}
      </ul>
      {admin && (
        <>
          {(invites ?? []).filter((i) => !i.accepted && !i.revoked).length > 0 && (
            <ul className="mt-2 space-y-1" data-testid="external-invites">
              {(invites ?? []).filter((i) => !i.accepted && !i.revoked).map((i) => (
                <li key={i.id} className="flex items-center gap-2 text-sm" data-testid={`external-invite-${i.id}`}>
                  <span className="truncate text-xs text-mute" dir="ltr">{i.email}</span>
                  <span className="rounded bg-sideOn px-1 text-xs text-mute">{t('ext.invite_pending')}</span>
                  <button type="button" className="btn ms-auto px-1.5 py-0.5 text-xs" data-testid={`external-invite-revoke-${i.id}`}
                    onClick={() => revoke.mutate({ inviteId: i.id })}>{t('ext.invite_revoke')}</button>
                </li>))}
            </ul>)}
          <form className="mt-2 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (email.trim()) invite.mutate({ email: email.trim() }, { onSuccess: () => setEmail('') }); }}>
            <label className="flex-1 text-xs font-semibold">{t('ext.invite_email')}
              <input type="email" className="input mt-1 font-normal" data-testid="external-invite-email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <button type="submit" className="btn btn-accent px-2 py-1 text-xs" data-testid="external-invite-submit" disabled={!email.trim() || invite.isPending}>{t('ext.invite_send')}</button>
          </form>
        </>)}
      {err && <p role="alert" className="mt-1 text-sm text-lateInk" data-testid="external-guests-error">{errText(err, t)}</p>}
    </div>
  );
}

/** 8071: the channel's Threads view - All / Started by me / Following, paged by the door's cursor. */
function ChannelThreadsView({ channelId, onOpen }: { channelId: string; onOpen: (threadId: string) => void }) {
  const { t, i18n } = useTranslation();
  const [filter, setFilter] = useState<'all' | 'started' | 'following'>('all');
  const roots = useChannelThreadRoots(channelId, filter);
  const items = roots.data?.pages.flatMap((pg) => pg.items) ?? [];
  return (
    <section className="space-y-2" data-testid="cth-roots" aria-label={t('cth.threads_view')}>
      <div className="flex gap-1" role="group" aria-label={t('cth.filter')}>
        {(['all', 'started', 'following'] as const).map((f) => (
          <button key={f} type="button" className={`btn px-2 py-1 text-xs ${filter === f ? 'btn-accent' : ''}`} aria-pressed={filter === f} data-testid={`cth-filter-${f}`} onClick={() => setFilter(f)}>{t(`cth.filter_${f}`)}</button>
        ))}
      </div>
      {roots.isError && <p role="alert" className="text-sm text-lateInk" data-testid="cth-roots-error">{errText(roots.error, t)}</p>}
      {items.length === 0 && !roots.isLoading && !roots.isError && <p className="text-sm text-mute" data-testid="cth-roots-empty">{t('cth.empty')}</p>}
      <ul className="space-y-1">
        {items.map((r) => (
          <li key={r.thread_id}>
            <button type="button" className="card flex w-full items-center gap-2 p-2 text-start hover:bg-hover" data-testid={`cth-root-${r.thread_id}`} onClick={() => onOpen(r.thread_id)}>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold" dir="auto">{r.subject}</span>
                <span className="text-xs text-mute"><PersonTag name={r.started_by.display_name} employeeId={r.started_by.employee_id} /> · {t('cth.replies', { count: r.reply_count })} · {fmtDateTime(r.last_reply_at, i18n.language)}</span>
              </span>
              {r.following && <Bell size={12} className="shrink-0 text-accent" data-testid={`cth-following-${r.thread_id}`} aria-label={t('cth.following')} />}
            </button>
          </li>
        ))}
      </ul>
      {roots.hasNextPage && <button type="button" className="btn px-2 py-1 text-xs" data-testid="cth-more" disabled={roots.isFetchingNextPage} onClick={() => void roots.fetchNextPage()}>{t('cth.more')}</button>}
    </section>
  );
}

/** 8071: the thread side panel - the parent message on top, the thread's replies below, its own composer, follow/unfollow,
 * a link to the full page and a close button. Focus lands on the panel; Escape closes it. */
function ThreadPanel({ id, features, meId, targets, onClose }: { id: string; features?: MessagingFeaturesState; meId: string; targets: MentionTarget[]; onClose: () => void }) {
  const { t } = useTranslation();
  const me = useMe(true);
  const q = useThread(id);
  const reply = useReply(id);
  const follow = useFollowThread();
  const qc = useQueryClient();
  const [body, setBody] = useState('');
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => { ref.current?.focus(); }, [id]);
  const th = q.data;
  const author = { id: me.data?.user.id ?? '', display_name: me.data?.user.display_name ?? '', employee_id: me.data?.user.employee_id ?? null };
  const send = () => {
    const text = body.trim();
    if (!text) return;
    setBody('');
    reply.mutate({ body: text, author }, { onError: () => setBody(text), onSuccess: () => { if (th?.parent_channel_id) void qc.invalidateQueries({ queryKey: ['thread', th.parent_channel_id] }); } });
  };
  return (
    <aside ref={ref} tabIndex={-1} role="complementary" aria-label={t('cth.panel')} data-testid="cth-panel"
      className="card space-y-2 border-accent p-3 outline-hidden focus:ring-2 focus:ring-accent"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div className="flex items-center gap-2">
        <h3 className="flex items-center gap-1 text-sm font-bold"><MessagesSquare size={12} aria-hidden />{t('cth.panel')}</h3>
        <span className="ms-auto flex gap-1">
          {th && <button type="button" className="btn px-1.5 py-0.5" data-testid="cth-follow" aria-pressed={th.following === true}
            aria-label={t(th.following ? 'cth.unfollow' : 'cth.follow')} title={t(th.following ? 'cth.unfollow' : 'cth.follow')}
            disabled={follow.isPending} onClick={() => follow.mutate({ id, on: th.following !== true })}>{th.following ? <BellOff size={12} aria-hidden /> : <Bell size={12} aria-hidden />}</button>}
          <Link to={`/connect/chat/${id}`} className="btn px-1.5 py-0.5" data-testid="cth-open-full" aria-label={t('cth.open_full')} title={t('cth.open_full')}><ArrowLeft size={12} className="rtl:rotate-180" aria-hidden /></Link>
          <button type="button" className="btn px-1.5 py-0.5" data-testid="cth-close" aria-label={t('common.close')} onClick={onClose}><X size={12} aria-hidden /></button>
        </span>
      </div>
      {q.isError && <p role="alert" className="text-sm text-lateInk" data-testid="cth-panel-error">{errText(q.error, t)}</p>}
      {!th && !q.isError && <p className="text-sm text-mute" data-testid="cth-panel-loading">{t('common.loading')}</p>}
      {th && (
        <>
          <Bubble m={th.original} testid="cth-original" label={t('messages.original')} meId={meId} threadId={id} features={features} targets={targets} onForwarded={() => undefined} />
          <section aria-label={t('messages.replies')} data-testid="cth-panel-replies" className="max-h-80 space-y-2 overflow-y-auto">
            {th.replies.length === 0 && <p className="text-sm text-mute" data-testid="cth-panel-empty">{t('messages.no_replies')}</p>}
            {[...th.replies].sort((a, b) => a.created_at.localeCompare(b.created_at)).map((r) => <Bubble key={r.id} m={r} testid={`cth-reply-${r.id}`} meId={meId} threadId={id} features={features} targets={targets} onForwarded={() => undefined} />)}
          </section>
          <div data-testid="cth-composer">
            <MentionTextarea id="cth-reply-body" testid="cth-reply-body" className="input min-h-16" maxLength={BODY_MAX} placeholder={t('messages.reply_placeholder')} value={body} onChange={setBody} targets={targets}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }} />
            {reply.isError && <p role="alert" className="mt-1 text-sm text-lateInk" data-testid="cth-reply-error">{errText(reply.error, t)}</p>}
            <div className="mt-1 flex justify-end"><button type="button" className="btn btn-accent px-2 py-1 text-xs" data-testid="cth-send" disabled={!body.trim() || reply.isPending} onClick={send}><Send size={12} className="rtl:-scale-x-100" aria-hidden />{t('messages.send')}</button></div>
          </div>
        </>
      )}
    </aside>
  );
}

// MSG-1 GAP-3 (2895): the task proposals of a thread - propose from a message, withdraw (the proposer), link an existing task (a member).
function TaskProposalsBar({ threadId, meId }: { threadId: string; meId: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const proposals = useTaskProposals(threadId, open);
  const withdraw = useWithdrawTaskProposal(threadId);
  const link = useLinkTaskProposal(threadId);
  const [taskId, setTaskId] = useState<Record<string, string>>({});
  const rows = proposals.data ?? [];
  return (
    <div>
      <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="task-proposals-toggle" aria-expanded={open}
        onClick={() => setOpen((v) => !v)}>
        <ListPlus size={12} aria-hidden />{t('messages.task_proposals', { count: rows.length })}</button>
      {open && (
        <div className="mt-1 space-y-1 rounded border border-line p-2" data-testid="task-proposals-panel">
          {rows.length === 0 && <p className="text-xs text-mute" data-testid="task-proposals-empty">{t('messages.task_proposals_empty')}</p>}
          {rows.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`task-proposal-${r.id}`}>
              <span className="font-semibold" dir="auto">{r.title}</span>
              <span className="chip bg-card2 text-mute" data-testid={`task-proposal-status-${r.id}`}>{t(`messages.proposal_status_${r.status}`)}</span>
              {r.status === 'pending' && r.proposed_by === meId && (
                <button type="button" className="btn-ghost text-xs" data-testid={`proposal-withdraw-${r.id}`} disabled={withdraw.isPending}
                  onClick={() => withdraw.mutate(r.id)}>{t('messages.proposal_withdraw')}</button>)}
              {r.status === 'pending' && (
                <span className="ms-auto inline-flex items-center gap-1">
                  <input className="input w-40 px-1 py-0.5 text-xs" placeholder={t('messages.proposal_task_id_ph')} data-testid={`proposal-task-input-${r.id}`}
                    value={taskId[r.id] ?? ''} onChange={(e) => setTaskId({ ...taskId, [r.id]: e.target.value })} />
                  <button type="button" className="btn-ghost text-xs" data-testid={`proposal-link-${r.id}`} disabled={link.isPending || !(taskId[r.id] ?? '').trim()}
                    onClick={() => link.mutate({ id: r.id, task_id: (taskId[r.id] ?? '').trim() })}>{t('messages.proposal_link')}</button>
                </span>
              )}
              {r.status === 'linked' && r.task_id && <span className="text-xs text-mute" data-testid={`proposal-task-${r.id}`}>{r.task_id}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ThreadView({ id, features }: { id: string; features?: MessagingFeaturesState }) {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const focus = params.get('focus');
  const me = useMe(true);
  const nav = useNavigate();
  const listThreads = useMessageThreads(false);
  const presOn = usePresenceFeatures().data?.enabled === true; // 8072: dots on the participants strip
  const contacts = useMessageContacts();
  const q = useThread(id);
  const read = useMarkRead();
  const pinsFx = usePinsFeatures();
  const pinThread = usePinThread();
  const pinMsg = usePinMessage(id);
  const cthFx = useChannelThreadsFeatures();
  const startCth = useStartChannelThread();
  const followCth = useFollowThread();
  const [cthView, setCthView] = useState(false);
  const [panelThread, setPanelThread] = useState<string | null>(null);
  const [panel, setPanel] = useState(false);
  const reply = useReply(id);
  const lpFx = useLinkPreviewFeatures();
  const hidePreview = useHideLinkPreview(id);
  const e2eReply = useE2eReply(id);
  const upgrade = useUpgradeThread();
  const distribute = useDistributeKeys();
  const settings = useE2eSettings();
  const [body, setBody] = useState('');
  const [suppressedPreviews, setSuppressedPreviews] = useState<string[]>([]);
  const [extras, setExtras] = useState<{ files: { id: string; name: string }[]; links: MessageLinkInput[] }>({ files: [], links: [] });
  const chatUpload = useUploadChatAttachment(id); // FT-10's own upload door, kept alongside M1's ComposerExtras path
  const [chatFiles, setChatFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // 8077: drafts. The composer autosaves per thread (the door's debounce), restores my draft on open with the cursor at
  // the end, and carries the draft's staged attachment ids through to the send. Offline the text waits in localStorage
  // and syncs on the next save or reconnect; last write wins. An archived or muted thread keeps its draft read-only
  // (the door refuses), so the autosave does not even try there.
  const draftsFx = useDraftFeatures();
  // Ask in chat is live only while Ask + the Connect surface + the Connect Ask switch are all on;
  // otherwise "/ask ..." is an ordinary message and no text is swallowed.
  const askFx = useAskFeatures();
  const connectAskFx = useConnectAskFeatures();
  const chatAskOn = askFx.data?.enabled === true && connectAskFx.data?.enabled === true
    && normalizeAskExperience((askFx.data as { experience?: Parameters<typeof normalizeAskExperience>[0] } | undefined)?.experience).connect;
  const putDraft = usePutDraft(id);
  const putDraftRef = useRef(putDraft.mutate);
  useEffect(() => { putDraftRef.current = putDraft.mutate; });
  const draftsOn = draftsFx.data?.enabled === true;
  const draftDebounce = draftsFx.data?.save_debounce_ms ?? 1500;
  const draftRestoredRef = useRef<string | null>(null); // the thread whose draft was restored; no render needed for it
  const [restoredAttIds, setRestoredAttIds] = useState<string[]>([]);
  const lastSavedRef = useRef('');
  useEffect(() => {
    if (!q.data || q.data.id !== id || draftRestoredRef.current === id) return;
    draftRestoredRef.current = id;
    const d = q.data.my_draft;
    lastSavedRef.current = d?.body ?? '';
    const raf = requestAnimationFrame(() => {
      setRestoredAttIds(d?.attachment_ids ?? []);
      if (d?.body) {
        setBody(d.body);
        const el = document.querySelector<HTMLTextAreaElement>('[data-testid="reply-body"]');
        if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [q.data, id]);
  useEffect(() => {
    if (!draftsOn || !q.data || q.data.id !== id || draftRestoredRef.current !== id) return;
    if (q.data.archived || q.data.muted) return;
    const text = body;
    if (text === lastSavedRef.current) return;
    const key = `connect-draft-${id}`;
    const atts = restoredAttIds;
    const timer = setTimeout(() => {
      lastSavedRef.current = text;
      putDraftRef.current({ body: text, attachment_ids: atts }, {
        onError: () => { try { localStorage.setItem(key, JSON.stringify({ body: text })); } catch { /* storage full or blocked: the draft stays in the composer */ } },
        onSuccess: () => { try { localStorage.removeItem(key); } catch { /* ignore */ } },
      });
    }, draftDebounce);
    return () => clearTimeout(timer);
  }, [body, draftsOn, draftDebounce, id, q.data, restoredAttIds]);
  useEffect(() => {
    if (!draftsOn) return;
    const key = `connect-draft-${id}`;
    const sync = () => {
      let stashed: { body?: unknown } | null;
      try { stashed = JSON.parse(localStorage.getItem(key) ?? 'null') as { body?: unknown } | null; } catch { stashed = null; }
      if (stashed && typeof stashed.body === 'string' && stashed.body !== lastSavedRef.current) {
        lastSavedRef.current = stashed.body;
        putDraftRef.current({ body: stashed.body, attachment_ids: restoredAttIds }, { onSuccess: () => { try { localStorage.removeItem(key); } catch { /* ignore */ } } });
      }
    };
    window.addEventListener('online', sync);
    return () => window.removeEventListener('online', sync);
  }, [draftsOn, id, restoredAttIds]);
  const [decrypted, setDecrypted] = useState<Record<string, string>>({});
  const [e2eError, setE2eError] = useState<string | null>(null);
  const [keyWarning, setKeyWarning] = useState(false);
  const [e2eBusy, setE2eBusy] = useState(false);
  // Opening a thread marks it read, once per thread.
  const { mutate: markRead } = read;
  const loaded = q.data?.id;
  useEffect(() => { if (loaded) markRead(loaded); }, [loaded, markRead]);
  useEffect(() => {
    if (!focus || !q.data) return;
    const el = document.querySelector(`[data-mid="${focus}"]`);
    if (el) { el.scrollIntoView?.({ block: 'center' }); el.classList.add('ring-2', 'ring-accent'); }
  }, [focus, q.data]);
  const th = q.data as E2eMessageThread | undefined;
  const keys = useThreadKeys(id, th?.e2e === true);
  const dir = useE2eDirectory(th ? th.participants.map((p) => p.id) : [], !!settings.data?.enabled && !!th);
  const myDeviceId = () => localStorage.getItem('sham-e2e-device-id');
  // The channel key of a version: this device's copy, or my envelope of the version from the server.
  const channelKeyFor = async (version: number): Promise<Uint8Array | null> => {
    const stored = await getChannelKey(id, version);
    if (stored) return stored;
    const entry = keys.data?.versions.find((k) => k.version === version);
    const did = myDeviceId();
    if (!entry || !did) return null;
    const env = entry.envelopes[did];
    if (!env) return null;
    const priv = await getDeviceKey(did);
    if (!priv) return null;
    const raw = await unwrapChannelKey(env, priv);
    await storeChannelKey(id, version, raw);
    return raw;
  };
  // Decrypt every encrypted message once its version arrives; the clear text never leaves this device.
  useEffect(() => {
    if (!th?.e2e || !keys.data) return;
    let live = true;
    void (async () => {
      const next: Record<string, string> = {};
      for (const m of [th.original, ...th.replies]) {
        if (!m.e2e || m.key_version === null) continue;
        try {
          const key = await channelKeyFor(m.key_version);
          if (key) next[m.id] = await decryptMessage(key, id, m.key_version, m.body);
        } catch { /* stays locked: the key or the bytes do not match */ }
      }
      if (live) setDecrypted((cur) => ({ ...cur, ...next }));
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [th?.e2e, keys.data]);
  // TOFU pinning + certificate check: a fingerprint that changed since I last saw it is a warning, not a silent accept.
  useEffect(() => {
    if (!dir.data) return;
    let pins: Record<string, string> = {};
    try { pins = JSON.parse(localStorage.getItem('sham-e2e-pins') ?? '{}') as Record<string, string>; } catch { pins = {}; }
    const next = { ...pins };
    void (async () => {
      let changed = false;
      for (const u of dir.data.users) {
        if (pins[u.user_id] && pins[u.user_id] !== u.identity_fingerprint) changed = true;
        next[u.user_id] = u.identity_fingerprint;
        for (const d of u.devices) {
          if (d.state !== 'active') continue;
          if (!(await verifyDeviceCertificate(u.identity_public_key, d.device_signing_public_key, d.device_public_key, d.certificate))) changed = true;
        }
      }
      localStorage.setItem('sham-e2e-pins', JSON.stringify(next));
      if (changed) setKeyWarning(true);
    })();
  }, [dir.data]);
  if (q.isError) return <p role="alert" data-testid="thread-missing" className="p-6 text-mute">{t('messages.missing')}</p>;
  const th: MessageThread | undefined = q.data;
  if (!th) return <LoadingSkeleton rows={mobileSkeleton('list', 3).rows} height={mobileSkeleton('list', 3).heightPx} />;
  if (!th) return <LoadingSkeleton rows={3} />;
  const replies = [...th.replies].sort((a, b) => b.created_at.localeCompare(a.created_at)); // newest first, whatever the order of arrival
  const author = { id: me.data?.user.id ?? '', display_name: me.data?.user.display_name ?? '', employee_id: me.data?.user.employee_id ?? null };
  const other = th.participants.find((p) => p.id !== author.id);
  const byId = new Map([th.original, ...th.replies].map((m) => [m.id, m]));
  const pinnedHere = listThreads.data?.items.find((x) => x.id === id)?.pinned === true;
  // 8071: a top channel offers the Threads view and flow marks; a channel thread offers the follow toggle.
  const cthOn = cthFx.data?.enabled === true;
  const isTopChannel = th.kind === 'channel' && !th.parent_channel_id;
  const isChannelThread = th.parent_channel_id != null;
  const openThreadPanel = (rootId: string, threadId: string | null) => {
    if (threadId) { setPanelThread(threadId); return; }
    startCth.mutate({ id: rootId }, { onSuccess: (t2) => setPanelThread(t2.id) });
  };
  const jumpTo = (mid: string) => { setParams((prev) => { prev.set('focus', mid); return prev; }); };
  // CON-1: name-matching suggestions come from my messaging contacts plus this thread's participants.
  const cc = contacts.data;
  const targets = dedupeTargets([...(cc?.manager ? [cc.manager] : []), ...(cc?.reports ?? []), ...th.participants]);
  const open = features?.enabled === true;
  const send = async () => {
    const text = body.trim();
    if (!text) return; // a message still needs its text; files alone do not send
    // Ask in chat: "/ask <question>" never posts to the thread; it opens the private Ask panel with the question.
    const askCmd = chatAskOn ? /^\/ask[ \t]+(\S[\s\S]*)$/.exec(text) : null;
    if (askCmd) {
      setBody('');
      window.dispatchEvent(new CustomEvent('chat-ask:question', { detail: { threadId: id, question: askCmd[1]!.trim() } }));
      return;
    }
    if (th.e2e) {
      setE2eError(null);
      const latest = keys.data?.versions[0];
      if (!latest) { setE2eError(t('e2e.no_key')); return; }
      try {
        const key = await channelKeyFor(latest.version);
        if (!key) { setE2eError(t('e2e.no_key')); return; }
        const wire = await encryptMessage(key, id, latest.version, text);
        setBody('');
        e2eReply.mutate({ ciphertext: wire, key_version: latest.version }, { onError: () => setBody(text) });
      } catch {
        setE2eError(t('e2e.send_failed'));
      }
    setUploading(true);
    try {
      const chatIds: string[] = [];
      for (const f of chatFiles) chatIds.push((await chatUpload.mutateAsync({ file: f })).id);
      const ids = [...chatIds, ...restoredAttIds, ...(open ? extras.files.map((f) => f.id) : [])];
      const ex: MessageExtras = open ? { attachment_ids: ids.length ? ids : undefined, links: extras.links } : (ids.length ? { attachment_ids: ids } : {});
      setBody('');
      setChatFiles([]);
      setExtras({ files: [], links: [] });
      // 8077: the send clears the draft server-side (msg_reply); reset the local baseline with it.
      lastSavedRef.current = '';
      setRestoredAttIds([]);
      try { localStorage.removeItem(`connect-draft-${id}`); } catch { /* ignore */ }
      const mention_user_ids = undefined; // the server resolves @1234 tokens in the text; explicit ids are for other clients
      // 8074: the links I crossed out in the composer are hidden on the sent message for everyone (the sender hide).
      const suppressed = suppressedPreviews;
      setSuppressedPreviews([]);
      reply.mutate({ body: text, author, mention_user_ids, ...ex }, {
        onError: () => setBody(text), // the text comes back with the error
        onSuccess: (t2) => {
          if (!suppressed.length) return;
          const mine = [t2.original, ...t2.replies].filter((m) => m.author.id === author.id && m.body === text).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
          if (!mine) return;
          for (const u of suppressed) void previewUrlHash(u).then((h) => hidePreview.mutate({ id: mine.id, url_hash: h, hidden: true })).catch((err: unknown) => { console.warn('[p1] Messages.tsx operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
        },
      });
    } finally {
      setUploading(false);
    }
  };
  // A participant with no identity is absent from the directory, so readiness is measured against the participants.
  const readyIds = new Set((dir.data?.users ?? []).filter((u) => u.devices.some((d) => d.state === 'active')).map((u) => u.user_id));
  const notReady = th.participants.filter((p) => !readyIds.has(p.id));
  const canUpgrade = !!settings.data?.enabled && !th.e2e && !!dir.data && notReady.length === 0;
  const distributeFreshKey = async (version: number) => {
    const raw = generateChannelKeyBytes();
    const envelopes: Record<string, E2eEnvelope> = {};
    for (const u of dir.data!.users) for (const d of u.devices.filter((x) => x.state === 'active')) envelopes[d.id] = await wrapChannelKey(raw, d.device_public_key);
    await new Promise<void>((ok, bad) => distribute.mutate({ threadId: id, version, envelopes }, { onSuccess: () => ok(), onError: (e) => bad(e) }));
    await storeChannelKey(id, version, raw);
  };
  // M1: the read state of a 1:1 thread - "seen" under my newest message.
  const myLast = [th.original, ...th.replies].filter((m) => m.author.id === author.id).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const seenAt = myLast && features?.show_read_state !== false ? myLast.read_by?.find((r) => r.user.id !== author.id)?.read_at : undefined;
  const upgradeThread = async () => {
    setE2eError(null);
    setE2eBusy(true);
    try {
      await new Promise<void>((ok, bad) => upgrade.mutate(id, { onSuccess: () => ok(), onError: (e) => bad(e) }));
      await distributeFreshKey(1);
    } catch {
      setE2eError(t('e2e.upgrade_failed'));
    } finally {
      setE2eBusy(false);
    }
  };
  const rotateKeys = async () => {
    setE2eError(null);
    setE2eBusy(true);
    try {
      await distributeFreshKey((keys.data?.versions[0]?.version ?? 0) + 1);
    } catch {
      setE2eError(t('e2e.rotate_failed'));
    } finally {
      setE2eBusy(false);
    }
  };
  const anyReplyError = reply.isError ? reply.error : e2eReply.isError ? e2eReply.error : null;
  return (
    <div className="space-y-3 p-4" data-testid="thread-detail">
      <UnsavedGuard scope="composers" dirty={!!body.trim()} label={t('ui.guard_message')} onSave={() => { void send(); return true; }} />
      <Link to="/connect/chat" className="btn md:hidden" data-testid="thread-back"><ArrowLeft size={14} className="rtl:rotate-180" />{t('messages.back')}</Link>
      <div>
        <div className="flex items-center gap-2">
          <h2 className="flex items-center gap-2 text-xl font-bold" dir="auto" data-testid="thread-title">
          {th.subject}
          {th.e2e && <span className="flex items-center gap-1 text-sm font-semibold text-mute" data-testid="thread-e2e-badge"><Lock size={14} aria-hidden />{t('e2e.badge')}</span>}
        </h2>
          {pinsFx.data?.enabled === true && (
            <>
              <button type="button" className="btn px-1.5 py-0.5" data-testid="thread-pin-toggle" aria-pressed={pinnedHere}
                aria-label={t(pinnedHere ? 'pins.unpin_thread' : 'pins.pin_thread')} title={t(pinnedHere ? 'pins.unpin_thread' : 'pins.pin_thread')}
                disabled={pinThread.isPending} onClick={() => pinThread.mutate({ id, on: !pinnedHere })}>{pinnedHere ? <PinOff size={12} /> : <Pin size={12} />}</button>
              <button type="button" className="btn px-1.5 py-0.5" data-testid="thread-pins" aria-expanded={panel} onClick={() => setPanel((v) => !v)}>
                <Pin size={12} aria-hidden /><span className="text-xs" data-testid="thread-pins-count">{th.pinned_ids?.length ?? 0}</span>
              </button>
            </>
          )}
          {isTopChannel && cthOn && (
            <button type="button" className="btn px-1.5 py-0.5" data-testid="channel-threads-toggle" aria-expanded={cthView}
              aria-label={t('cth.threads_view')} title={t('cth.threads_view')} onClick={() => setCthView((v) => !v)}>
              <MessagesSquare size={12} aria-hidden />{t('cth.threads_view')}
            </button>
          )}
          {isChannelThread && cthOn && (
            <button type="button" className="btn px-1.5 py-0.5" data-testid="thread-follow-toggle" aria-pressed={th.following === true}
              aria-label={t(th.following ? 'cth.unfollow' : 'cth.follow')} title={t(th.following ? 'cth.unfollow' : 'cth.follow')}
              disabled={followCth.isPending} onClick={() => followCth.mutate({ id, on: th.following !== true })}>
              {th.following ? <BellOff size={12} aria-hidden /> : <Bell size={12} aria-hidden />}{t(th.following ? 'cth.following' : 'cth.follow')}
            </button>
          )}
        </div>
        <p className="flex flex-wrap items-center gap-1 text-sm text-mute">{t('messages.between')} {th.participants.map((p, i) => <span key={p.id} className="inline-flex items-center gap-1">{i > 0 && <span className="me-1">·</span>}<PresenceDot show={presOn} presence={p.presence} /><PersonTag name={p.display_name} employeeId={p.employee_id} /></span>)}</p>
      <TaskProposalsBar threadId={id} meId={author.id} />
      </div>
      {keyWarning && <p role="alert" className="rounded-md bg-waitBg p-2 text-sm text-waitInk" data-testid="thread-key-warning">{t('e2e.key_changed')}</p>}
      {settings.data?.enabled && !th.e2e && (
        <div className="card flex flex-wrap items-center gap-2 p-3" data-testid="thread-e2e-upgrade-box">
          <p className="text-sm text-mute">{t('e2e.upgrade_note')}</p>
          <button className="btn" data-testid="thread-upgrade" disabled={!canUpgrade || e2eBusy} onClick={() => void upgradeThread()}><ShieldCheck size={14} />{t('e2e.upgrade')}</button>
          {!!dir.data && notReady.length > 0 && (
            <p className="w-full text-sm text-mute" data-testid="thread-upgrade-not-ready">
              {t('e2e.upgrade_not_ready')}: {notReady.map((p) => p.display_name).join(', ')}
            </p>
          )}
        </div>
      )}
      {th.e2e && (
        <div className="card flex flex-wrap items-center gap-2 p-3" data-testid="thread-e2e-box">
          <p className="text-sm text-mute">{t('e2e.encrypted_note')}</p>
          <button className="btn" data-testid="thread-rotate" disabled={e2eBusy || !dir.data} onClick={() => void rotateKeys()}><RotateCw size={14} />{t('e2e.rotate')}</button>
        </div>
      )}
      {panel && pinsFx.data?.enabled === true && (
        <aside className="card space-y-2 border-accent p-3" data-testid="pins-panel" aria-label={t('pins.panel')}>
          <h3 className="flex items-center gap-1 text-sm font-bold"><Pin size={12} aria-hidden />{t('pins.panel')}</h3>
          {(th.pinned_ids?.length ?? 0) === 0 && <p className="text-sm text-mute" data-testid="pins-empty">{t('pins.panel_empty')}</p>}
          <ul className="space-y-1">
            {(th.pinned_ids ?? []).map((mid) => {
              const pm = byId.get(mid);
              if (!pm) return null;
              return (
                <li key={mid} className="flex items-center gap-2 rounded border border-line p-2" data-testid={`pins-row-${mid}`}>
                  <span className="min-w-0 flex-1 truncate text-sm" dir="auto"><PersonTag name={pm.author.display_name} employeeId={pm.author.employee_id} /> <span className="text-mute">{pm.body.slice(0, 80)}</span></span>
                  <button type="button" className="btn px-1.5 py-0.5 text-xs" data-testid={`pins-jump-${mid}`} onClick={() => jumpTo(mid)}>{t('pins.jump')}</button>
                  <button type="button" className="btn px-1.5 py-0.5 text-xs" data-testid={`pins-unpin-${mid}`} disabled={pinMsg.isPending} onClick={() => pinMsg.mutate({ id: mid, on: false })}>{t('pins.unpin')}</button>
                </li>
              );
            })}
          </ul>
        </aside>
      )}
      <SearchBox fixedThread={id} />
      {th.kind === 'channel' && !th.parent_channel_id && <ChannelBar th={th} meId={author.id} />}
      {startCth.isError && <p role="alert" className="text-sm text-lateInk" data-testid="cth-start-error">{errText(startCth.error, t)}</p>}
      {cthView && isTopChannel && cthOn && <ChannelThreadsView channelId={id} onOpen={(tid) => setPanelThread(tid)} />}
      {!cthView && (
      <>
      <Bubble m={th.original} testid="msg-original" label={t('messages.original')} decrypted={decrypted[th.original.id]} meId={author.id} threadId={id} features={features} targets={targets} onForwarded={(tid) => nav(`/connect/chat/${tid}`)}  seenAt={myLast?.id === th.original.id ? seenAt : undefined} cthFlow={isTopChannel && cthOn} onThreadOpen={openThreadPanel} />
      {th.archived && <p className="rounded-md bg-waitBg p-2 text-sm text-waitInk" data-testid="thread-readonly">{t('channels.archived_note')}</p>}
      {!th.archived && <div className="card p-3" data-testid="reply-box">
        <label htmlFor="reply-body" className="text-sm font-semibold">{t('messages.reply')}</label>
        <MentionTextarea id="reply-body" testid="reply-body" className="input mt-1 min-h-20" maxLength={draftsOn && draftsFx.data?.max_draft_chars ? Math.min(BODY_MAX, draftsFx.data.max_draft_chars) : BODY_MAX} placeholder={t('messages.reply_placeholder')} value={body} onChange={setBody} targets={targets}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }} />
        <p className="mt-1 text-xs text-mute" data-testid="reply-mention-hint">{t('messages.mention_hint')}</p>
        <ChatAsk threadId={id} />
        {lpFx.data?.enabled === true && (() => {
          const cap = lpFx.data?.max_previews_per_message ?? 3;
          const staged = [...new Set(extractPreviewUrls(body).map(normalizePreviewUrl))].slice(0, cap);
          const live = staged.filter((u) => !suppressedPreviews.includes(u));
          if (!live.length && !suppressedPreviews.length) return null;
          return (
            <div className="mt-1 flex flex-wrap items-center gap-1" data-testid="reply-staged-previews">
              {live.map((u) => (
                <span key={u} className="chip bg-card2 text-mute" data-testid={`reply-staged-${previewDomain(u)}`}>
                  <ExternalLink size={10} aria-hidden />{previewDomain(u)}
                  <button type="button" className="ms-1" aria-label={t('lp.suppress')} title={t('lp.suppress')} data-testid={`reply-staged-x-${previewDomain(u)}`}
                    onClick={() => setSuppressedPreviews((prev) => [...prev, u])}><X size={10} /></button>
                </span>
              ))}
              {suppressedPreviews.length > 0 && (
                <button type="button" className="text-xs text-accent" data-testid="reply-staged-restore" onClick={() => setSuppressedPreviews([])}>{t('lp.staged_restore', { count: suppressedPreviews.length })}</button>
              )}
            </div>
          );
        })()}
        <div className="mt-1 flex flex-wrap items-center gap-2"><MentionSuggest text={body} other={other} onPick={setBody} />
          <input ref={fileRef} type="file" multiple className="hidden" data-testid="reply-file" aria-label={t('messages.attach')} onChange={(e) => { setChatFiles((prev) => [...prev, ...Array.from(e.target.files ?? [])].slice(0, 10)); e.target.value = ''; }} />
          <button type="button" className="btn px-2 py-1 text-xs" data-testid="reply-attach" disabled={uploading || chatFiles.length >= 10} onClick={() => fileRef.current?.click()}><Paperclip size={14} aria-hidden />{t('messages.attach')}</button>
          <span className="text-xs text-mute">{t('messages.attach_hint')}</span>
        </div>
        {restoredAttIds.length > 0 && (
          <p className="mt-1 text-xs text-mute" data-testid="draft-attachments">{t('messages.draft_attachments', { count: restoredAttIds.length })}</p>
        )}
        {chatFiles.length > 0 && (
          <ul className="mt-2 space-y-1" data-testid="reply-files">
            {chatFiles.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-2 text-sm"><Paperclip size={14} aria-hidden /><span className="min-w-0 flex-1 truncate">{f.name}</span><button type="button" className="btn px-2 py-1 text-xs" data-testid={`reply-file-remove-${i}`} aria-label={t('messages.remove_attachment', { name: f.name })} onClick={() => setChatFiles((prev) => prev.filter((_, j) => j !== i))}><X size={14} aria-hidden /></button></li>
            ))}
          </ul>
        )}
        {open && <ComposerExtras extras={extras} setExtras={setExtras} testid="reply" features={features} />}
        {th.e2e && <p className="mt-1 text-xs text-mute" data-testid="reply-e2e-note">{t('e2e.composer_note')}</p>}
        {anyReplyError && <p role="alert" data-testid="reply-error" className="mt-1 text-lateInk">{errText(anyReplyError, t)}</p>}
        {e2eError && <p role="alert" data-testid="reply-e2e-error" className="mt-1 text-lateInk">{e2eError}</p>}
        {chatUpload.isError && <p role="alert" data-testid="reply-upload-error" className="mt-1 text-lateInk">{errText(chatUpload.error, t)}</p>}
        <div className="mt-2 flex justify-end"><button className="btn btn-accent" data-testid="reply-send" disabled={!body.trim() || reply.isPending || uploading || e2eReply.isPending || e2eBusy} onClick={() => void send()}><Send size={14} className="rtl:-scale-x-100" />{t('messages.send')}</button></div>
      </div>}
      <section aria-label={t('messages.replies')} data-testid="reply-list" className="space-y-2">
        <h3 className="text-sm font-semibold text-mute">{t('messages.replies_newest', { count: replies.length })}</h3>
        {replies.length === 0 && <p className="text-sm text-mute" data-testid="replies-empty">{t('messages.no_replies')}</p>}
        {replies.map((r) => <Bubble key={r.id} m={r} testid={`reply-${r.id}`} meId={author.id} threadId={id} features={features} targets={targets} onForwarded={(tid) => nav(`/connect/chat/${tid}`)} seenAt={myLast?.id === r.id ? seenAt : undefined} cthFlow={isTopChannel && cthOn} onThreadOpen={openThreadPanel} decrypted={decrypted[r.id]} />)}
      </section>
      </>
      )}
      {panelThread && <ThreadPanel id={panelThread} features={features} meId={author.id} targets={targets} onClose={() => setPanelThread(null)} />}
    </div>
  );
}

/** `subject`: a prefill from the command bar or the + button on a site page (UX-1); the person can edit it. */
function NewMessageDialog({ onClose, subject: initialSubject = '' }: { onClose: () => void; subject?: string }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const me = useMe(true);
  const contacts = useMessageContacts();
  const features = useMessageFeatures();
  const start = useStartThread();
  const startE2e = useE2eStartThread();
  const settings = useE2eSettings();
  const [to, setTo] = useState('');
  const [picked, setPicked] = useState<UserPickerItem[]>([]);
  const [subject, setSubject] = useState(initialSubject.slice(0, SUBJECT_MAX));
  const [body, setBody] = useState('');
  const [extras, setExtras] = useState<{ files: { id: string; name: string }[]; links: MessageLinkInput[] }>({ files: [], links: [] });
  const chatUpload = useUploadChatAttachment(null); // FT-10's staged upload for a thread not yet started
  const [chatFiles, setChatFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [encrypt, setEncrypt] = useState(false);
  const [e2eBusy, setE2eBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const c = contacts.data;
  const fx = features.data;
  const open = fx?.enabled === true || c?.open === true;
  const anyone = !!c?.can_message_anyone || open;
  const options = c ? [...(c.manager ? [{ ...c.manager, rel: 'manager' as const }] : []), ...c.reports.map((r) => ({ ...r, rel: 'report' as const }))] : [];
  // With a single contact (usually the direct manager) it is chosen already.
  const target = anyone ? picked[0]?.id : to || (options.length === 1 ? options[0]!.id : '');
  const none = !!c && !anyone && options.length === 0;
  // The recipient's directory entry (and mine) is what the encrypted start wraps the channel key for.
  const dir = useE2eDirectory(target && me.data ? [target, me.data.user.id] : [], encrypt && !!target && !!settings.data?.enabled);
  const submit = async () => {
    if (!encrypt) {
      start.mutate({ to_user_id: target!, subject: subject.trim(), body }, { onSuccess: (th) => { onClose(); nav(`/connect/chat/${th.id}`); } });
      return;
    }
    setLocalError(null);
    setE2eBusy(true);
    try {
      const myId = me.data?.user.id;
      const did = localStorage.getItem('sham-e2e-device-id');
      const myPriv = did ? await getDeviceKey(did) : undefined;
      if (!myId || !did || !myPriv) { setLocalError(t('e2e.setup_needed')); return; }
      const users = dir.data?.users ?? [];
      const recipient = users.find((u) => u.user_id === target);
      const mine = users.find((u) => u.user_id === myId);
      if (!recipient?.devices.some((d) => d.state === 'active') || !mine?.devices.some((d) => d.state === 'active')) { setLocalError(t('e2e.recipient_not_ready')); return; }
      // The client picks the thread id (a random uuid) so the first message can be encrypted under it: the AAD is '<id>:1'.
      const threadId = crypto.randomUUID();
      const raw = generateChannelKeyBytes();
      const envelopes: Record<string, E2eEnvelope> = {};
      for (const u of users) for (const d of u.devices.filter((x) => x.state === 'active')) envelopes[d.id] = await wrapChannelKey(raw, d.device_public_key);
      const wire = await encryptMessage(raw, threadId, 1, body);
      await storeChannelKey(threadId, 1, raw);
      startE2e.mutate({ thread_id: threadId, to_user_id: target!, subject: subject.trim(), ciphertext: wire, key_version: 1, envelopes },
        { onSuccess: (th) => { onClose(); nav(`/connect/chat/${th.id}`); } });
    } catch {
      setLocalError(t('e2e.start_failed'));
    } finally {
      setE2eBusy(false);
    }
  };
  return (
    <FormDialog open onClose={onClose} testid="new-message" withReason={false} title={t('messages.new')} submitLabel={t('messages.send')} busy={start.isPending || uploading || startE2e.isPending || e2eBusy} disabled={!target || !subject.trim() || !body.trim() || uploading}
      error={localError ?? (start.isError ? errText(start.error, t) : startE2e.isError ? errText(startE2e.error, t) : null)}
      onSubmit={() => { if (encrypt) { void submit(); return; }
        void (async () => {
          setUploading(true);
          try {
            const chatIds: string[] = [];
            for (const f of chatFiles) chatIds.push((await chatUpload.mutateAsync({ file: f })).id);
            const ids = [...chatIds, ...(open ? extras.files.map((f) => f.id) : [])];
            const ex: MessageExtras = open ? { attachment_ids: ids.length ? ids : undefined, links: extras.links } : (ids.length ? { attachment_ids: ids } : {});
            start.mutate({ to_user_id: target!, subject: subject.trim(), body, mention_user_ids: undefined, ...ex }, { onSuccess: (th) => { onClose(); nav(`/connect/chat/${th.id}`); } });
          } finally {
            setUploading(false);
          }
        })();
      }}>
      {anyone ? (
        <div><span className="text-sm font-semibold">{t('messages.to')}</span><PeoplePicker id="new-message-picker" single value={picked} onChange={setPicked} /></div>
      ) : (
        <label className="block text-sm font-semibold">{t('messages.to')}
          <Select className="input mt-1 font-normal" data-testid="new-message-to" value={target ?? ''} disabled={none} onChange={(e) => setTo(e.target.value)}>
            <option value="">{t('messages.choose')}</option>
            {options.map((o) => <option key={o.id} value={o.id} data-testid={`new-message-opt-${o.employee_id}`}>{o.display_name} ({o.employee_id}) — {t(o.rel === 'manager' ? 'messages.rel_manager' : 'messages.rel_report')}</option>)}
          </Select>
        </label>
      )}
      {none && <p className="rounded-md bg-waitBg p-2 text-sm text-waitInk" data-testid="new-message-none">{t('messages.no_contacts')}</p>}
      {settings.data?.enabled && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="new-message-e2e" checked={encrypt} onChange={(e) => setEncrypt(e.target.checked)} />
          <span className="font-semibold">{t('e2e.encrypt_new')}</span>
          <span className="text-xs text-mute">{t('e2e.encrypt_new_note')}</span>
        </label>
      )}
      <label className="block text-sm font-semibold">{t('messages.subject')}<input className="input mt-1 font-normal" data-testid="new-message-subject" maxLength={SUBJECT_MAX} value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
      <label className="block text-sm font-semibold">{t('messages.body')}<MentionTextarea testid="new-message-body" className="input mt-1 min-h-28 font-normal" maxLength={BODY_MAX} value={body} onChange={setBody} targets={dedupeTargets([...options, ...picked])} /></label>
      <p className="mt-1 text-xs text-mute" data-testid="new-message-mention-hint">{t('messages.mention_hint')}</p>
      <div className="mt-1 flex flex-wrap items-center gap-2"><MentionSuggest text={body} other={anyone ? picked[0] : options.find((o) => o.id === target)} onPick={setBody} />
        <input ref={fileRef} type="file" multiple className="hidden" data-testid="new-message-file" aria-label={t('messages.attach')} onChange={(e) => { setChatFiles((prev) => [...prev, ...Array.from(e.target.files ?? [])].slice(0, 10)); e.target.value = ''; }} />
        <button type="button" className="btn px-2 py-1 text-xs" data-testid="new-message-attach" disabled={uploading || chatFiles.length >= 10} onClick={() => fileRef.current?.click()}><Paperclip size={14} aria-hidden />{t('messages.attach')}</button>
        <span className="text-xs text-mute">{t('messages.attach_hint')}</span>
      </div>
      {chatFiles.length > 0 && (
        <ul className="mt-2 space-y-1" data-testid="new-message-files">
          {chatFiles.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2 text-sm"><Paperclip size={14} aria-hidden /><span className="min-w-0 flex-1 truncate">{f.name}</span><button type="button" className="btn px-2 py-1 text-xs" data-testid={`new-message-file-remove-${i}`} aria-label={t('messages.remove_attachment', { name: f.name })} onClick={() => setChatFiles((prev) => prev.filter((_, j) => j !== i))}><X size={14} aria-hidden /></button></li>
          ))}
        </ul>
      )}
      {chatUpload.isError && <p role="alert" data-testid="new-message-upload-error" className="mt-1 text-lateInk">{errText(chatUpload.error, t)}</p>}
      {open && <ComposerExtras extras={extras} setExtras={setExtras} testid="new-message" features={fx} />}
    </FormDialog>
  );
}

/** Highlight the hit line with the door's match ranges (offsets into the raw body, 8068). */
function SearchSnippet({ body, ranges }: { body: string; ranges: [number, number][] }) {
  if (!ranges.length) return <>{body}</>;
  const parts: React.ReactNode[] = [];
  let pos = 0;
  ranges.forEach(([a, b], i) => {
    if (a > pos) parts.push(body.slice(pos, a));
    parts.push(<mark key={i} data-testid="msg-hit-mark">{body.slice(a, b)}</mark>);
    pos = b;
  });
  if (pos < body.length) parts.push(body.slice(pos));
  return <>{parts}</>;
}

/** Connect chat search (8068): one box over all my threads, or scoped to one thread. Exact first, the fuzzy pass marked; keyset paging; hidden while the feature is off. */
function SearchBox({ fixedThread }: { fixedThread?: string }) {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const feat = useConnectSearchFeatures();
  const [q, setQ] = useState('');
  const [has, setHas] = useState<'' | 'attachment' | 'link' | 'voice'>('');
  const [fromQ, setFromQ] = useState('');
  const [from, setFrom] = useState<UserPickerItem | null>(null);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(0);
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const minLen = feat.data?.min_query_length ?? 2;
  const filters: ConnectSearchFilters = {
    ...(fixedThread ? { thread_id: fixedThread } : {}),
    ...(has ? { has } : {}),
    ...(from ? { from_user_id: from.id } : {}),
    ...(dateFrom ? { date_from: dateFrom } : {}),
    ...(dateTo ? { date_to: dateTo } : {}),
  };
  const hits = useMessageSearch(q, filters, minLen, cursors[page] ?? null);
  const items = hits.data?.hits ?? [];
  const picker = usePicker(fromQ);
  const searching = q.trim().length >= minLen;
  // Reset the paging whenever the query or a filter changes (derived-state reset during render, no effect).
  const sig = JSON.stringify([q, has, from?.id, dateFrom, dateTo]);
  const [prevSig, setPrevSig] = useState(sig);
  if (sig !== prevSig) { setPrevSig(sig); setPage(0); setCursors([null]); setActive(-1); }
  useEffect(() => {
    if (fixedThread) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key === '/' && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA' && !el.isContentEditable) { e.preventDefault(); inputRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fixedThread]);
  if (feat.data?.enabled !== true) return null;
  const jump = (h: MessageSearchHit) => { setOpen(false); setQ(''); nav(`/connect/chat/${h.thread_id}?focus=${h.message_id}`); };
  return (
    <div className="relative" data-testid={fixedThread ? 'msg-search-thread' : 'msg-search'}>
      <input ref={inputRef} className="input" data-testid="msg-search-input" placeholder={t(fixedThread ? 'messages.search_thread_placeholder' : 'messages.search_placeholder')} value={q}
        aria-label={t(fixedThread ? 'messages.search_thread_placeholder' : 'messages.search_placeholder')}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, -1)); }
          else if (e.key === 'Enter' && active >= 0 && items[active]) jump(items[active]);
          else if (e.key === 'Escape') { setOpen(false); inputRef.current?.blur(); }
        }} />
      {searching && (
        <div className="flex flex-wrap items-center gap-1 pt-1" data-testid="msg-search-filters">
          {!fixedThread && (['', 'attachment', 'link', 'voice'] as const).map((v) => (
            <button key={v || 'any'} type="button" className={`chip ${has === v ? 'bg-openBg text-openInk' : 'bg-card2 text-mute'}`} data-testid={v ? `msg-filter-has-${v}` : 'msg-filter-has-any'} onClick={() => setHas(v)}>{v ? t(`messages.search_has_${v}`) : t('messages.search_has')}</button>
          ))}
          <span className="relative">
            <input className="input w-40 px-2 py-0.5 text-xs" data-testid="msg-filter-from" placeholder={t('messages.search_from_placeholder')} value={from ? from.display_name : fromQ}
              onChange={(e) => { setFrom(null); setFromQ(e.target.value); }} aria-label={t('messages.search_from')} />
            {!from && fromQ.trim().length >= 2 && (picker.data ?? []).length > 0 && (
              <ul className="card absolute z-20 mt-1 max-h-40 w-56 overflow-y-auto" data-testid="msg-filter-from-results">
                {(picker.data ?? []).slice(0, 8).map((u) => (
                  <li key={u.id}><button type="button" className="block w-full p-1.5 text-start text-xs hover:bg-hover" data-testid={`msg-filter-from-${u.id}`} onClick={() => { setFrom(u); setFromQ(''); }}>{u.display_name}{u.employee_id ? ` · ${u.employee_id}` : ''}</button></li>
                ))}
              </ul>
            )}
          </span>
          <input type="date" className="input w-32 px-2 py-0.5 text-xs" data-testid="msg-filter-date-from" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} aria-label={t('messages.search_from_date')} />
          <input type="date" className="input w-32 px-2 py-0.5 text-xs" data-testid="msg-filter-date-to" value={dateTo} onChange={(e) => setDateTo(e.target.value)} aria-label={t('messages.search_to_date')} />
        </div>
      )}
      {searching && open && (
        <div className="card absolute z-10 mt-1 max-h-96 w-full overflow-y-auto" data-testid="msg-search-results" role="listbox">
          {hits.data?.fuzzy === true && <p className="border-b border-line p-2 text-xs text-mute" data-testid="msg-search-fuzzy-note">{t('messages.search_fuzzy')}</p>}
          {hits.isPending && <p className="p-3 text-sm text-mute" data-testid="msg-search-loading">{t('messages.search_loading')}</p>}
          {hits.isError && <p role="alert" className="p-3 text-sm text-lateInk" data-testid="msg-search-error">{errText(hits.error, t)}</p>}
          {hits.isSuccess && items.length === 0 && <p className="p-3 text-sm text-mute" data-testid="msg-search-empty">{t('messages.search_empty')}</p>}
          {items.map((h, i) => (
            <button key={h.message_id} type="button" role="option" aria-selected={i === active} tabIndex={i === active ? 0 : -1}
              className={`block w-full border-b border-line p-2 text-start hover:bg-hover ${i === active ? 'bg-hover' : ''}`} data-testid={`msg-hit-${h.message_id}`}
              onClick={() => jump(h)} onMouseEnter={() => setActive(i)}>
              <span className="flex items-baseline gap-2">
                <span className="text-sm font-semibold" dir="auto">{h.author.display_name}</span>
                <span className="truncate text-xs text-mute" dir="auto">{h.thread_subject}</span>
                <span className="ms-auto text-xs text-mute">{fmtDateTime(h.created_at, i18n.language)}</span>
              </span>
              <span className="block truncate text-sm" dir="auto"><SearchSnippet body={h.body} ranges={h.ranges.filter((r): r is [number, number] => r.length === 2)} /></span>
              {h.fuzzy && <span className="chip bg-waitBg text-waitInk" data-testid={`msg-hit-fuzzy-${h.message_id}`}>{t('messages.search_fuzzy')}</span>}
            </button>
          ))}
          {hits.isSuccess && (page > 0 || hits.data?.next_cursor) && (
            <div className="flex gap-2 p-2">
              {page > 0 && <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="msg-search-newer" onClick={() => setPage((n) => Math.max(0, n - 1))}>{t('messages.search_newer')}</button>}
              {hits.data?.next_cursor && <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="msg-search-older" onClick={() => { const nc = hits.data?.next_cursor; if (!nc) return; setCursors((c) => { const n = c.slice(0, page + 1); n[page + 1] = nc; return n; }); setPage((n) => n + 1); }}>{t('messages.search_older')}</button>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Messages: my threads on one side, the open thread on the other (`/connect/chat` and `/connect/chat/:threadId`). */
export function Messages() {
  const { t } = useTranslation();
  const { threadId } = useParams();
  const extGuest = useSession().data?.external_guest === true; // 8078: a guest sees exactly its channel - no new thread, no new channel
  const features = useMessageFeatures();
  const chFeatures = useChannelsFeatures();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [channeling, setChanneling] = useState(false);
  // UX-1: /messages?new=1&subject=... opens the new-message form with the subject filled in
  const [params] = useSearchParams();
  const [composingState, setComposing] = useState(false);
  const prefill = params.get('subject') ?? '';
  const wantNew = params.get('new') === '1';
  const composing = composingState || wantNew;
  const list = useMessageThreads(unreadOnly);
  const pinsFx = usePinsFeatures();
  const pinsOn = pinsFx.data?.enabled === true;
  const items = (list.data?.items ?? []) as E2eMessageThreadSummary[];
  // The server already orders pinned threads first; the group header marks where the pinned run ends.
  const pinnedCount = pinsOn ? items.filter((th) => th.pinned === true).length : 0;
  return (
    <div data-testid="page-messages">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h1 className="me-auto text-2xl font-bold">{t('connect.chat')}</h1>
        {!extGuest && chFeatures.data?.enabled === true && (
          <button className="btn" data-testid="messages-new-channel" onClick={() => setChanneling(true)}><Hash size={16} />{t('channels.new')}</button>)}
        {!extGuest && <button className="btn btn-accent" data-testid="messages-new" onClick={() => setComposing(true)}><SquarePen size={16} />{t('messages.new')}</button>}
      </div>
      <div className="card grid min-h-[calc(100dvh-9rem)] overflow-hidden md:grid-cols-[22rem_1fr]">
        <div className={`${threadId ? 'hidden md:block' : ''} border-e border-line`}>
          <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
            <SavedViews<Record<string, unknown>> screen="messages" value={{ unread: unreadOnly }} empty={{ unread: false }} onApply={(v) => setUnreadOnly(v.unread === true)} />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="messages-unread-only" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />{t('messages.unread_only')}</label>
            <span className="ms-auto text-xs text-mute" data-testid="messages-unread-total">{t('messages.unread_count', { count: list.data?.unread_total ?? 0 })}</span>
          </div>
          <div className="border-b border-line p-3">
            <SearchBox />
          </div>
          <ul data-testid="thread-list" aria-label={t('connect.chat')}>
            {pinnedCount > 0 && <li className="border-b border-line bg-card2 px-3 py-1 text-xs font-semibold text-mute" data-testid="thread-pinned-group">{t('pins.pinned_group')}</li>}
            {items.map((th, i) => (
              <Fragment key={th.id}>
                {pinnedCount > 0 && i === pinnedCount && <li className="border-b border-line bg-card2 px-3 py-1 text-xs font-semibold text-mute" data-testid="thread-other-group">{t('connect.chat')}</li>}
                <ThreadRow th={th} active={th.id === threadId} pinsOn={pinsOn} />
              </Fragment>
            ))}
          </ul>
          {list.isSuccess && !items.length && <p className="p-6 text-center text-mute" data-testid="threads-empty">{t(unreadOnly ? 'messages.empty_unread' : 'messages.empty')}</p>}
        </div>
        <div className={threadId ? '' : 'hidden md:block'}>
          {threadId ? <ThreadView key={threadId} id={threadId} features={features.data} /> : <p className="p-10 text-center text-mute" data-testid="thread-none">{t('messages.pick')}</p>}
        </div>
      </div>
      {composing && <NewMessageDialog subject={prefill} onClose={() => setComposing(false)} />}
      {channeling && <NewChannelDialog onClose={() => setChanneling(false)} />}
    </div>
  );
}
