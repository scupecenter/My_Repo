import { ArrowLeft, Lock, RotateCw, Send, ShieldCheck, SquarePen } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMe } from '@/api/hooks';
import { useDistributeKeys, useE2eDirectory, useE2eReply, useE2eSettings, useE2eStartThread, useThreadKeys, useUpgradeThread } from '@/api/e2e';
import type { E2eEnvelope, E2eMessageThread, E2eMessageThreadSummary } from '@/api/e2e';
import { useMarkRead, useMessageContacts, useMessageThreads, useReply, useStartThread, useThread } from '@/api/msg';
import { decryptMessage, encryptMessage, generateChannelKeyBytes, getChannelKey, getDeviceKey, storeChannelKey, unwrapChannelKey, verifyDeviceCertificate, wrapChannelKey } from '@/lib/e2eCrypto';
import type { MessageItem, UserPickerItem } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { PeoplePicker } from '@/components/PeoplePicker';
import { SavedViews } from '@/components/SavedViews';
import { PersonTag } from '@/components/PersonTag';
import { fmtDateTime } from '@/lib/time';
import { LoadingSkeleton } from '@/components/States';

const SUBJECT_MAX = 200, BODY_MAX = 5000;

function IdChip({ id }: { id?: string | null }) {
  return id ? <span className="mono rounded bg-card2 px-1 text-xs text-mute">{id}</span> : null;
}

function ThreadRow({ th, active }: { th: E2eMessageThreadSummary; active: boolean }) {
  const { t, i18n } = useTranslation();
  return (
    <li>
      <Link to={`/messages/${th.id}`} data-testid={`thread-${th.id}`} aria-current={active ? 'true' : undefined} data-unread={th.unread ? 'true' : 'false'}
        className={`block border-b border-line p-3 hover:bg-hover ${active ? 'border-s-2 border-s-accent bg-sideOn' : ''}`}>
        <div className="flex items-center gap-2">
          {th.unread && <span data-testid={`thread-unread-${th.id}`} className="h-2 w-2 shrink-0 rounded-full bg-accent"><span className="sr-only">{t('messages.unread')}</span></span>}
          <span className={`min-w-0 flex-1 truncate ${th.unread ? 'font-bold' : 'font-semibold'}`} dir="auto" data-testid={`thread-subject-${th.id}`}>{th.subject}</span>
          {th.e2e && <Lock size={12} aria-hidden data-testid={`thread-e2e-${th.id}`} title={t('e2e.badge')} className="shrink-0" />}
          <span className="shrink-0 text-xs text-mute">{fmtDateTime(th.last_message_at, i18n.language)}</span>
        </div>
        <div className="mt-0.5 flex items-center gap-1 text-sm text-mute"><span className="truncate">{th.other.display_name}</span><IdChip id={th.other.employee_id} /></div>
        {th.last_message_preview && <p className="mt-0.5 truncate text-sm text-mute" dir="auto" data-testid={`thread-preview-${th.id}`}>{th.last_message_preview}</p>}
      </Link>
    </li>
  );
}

function Bubble({ m, testid, label, decrypted }: { m: MessageItem & { e2e: boolean; key_version: number | null }; testid: string; label?: string; decrypted?: string | null }) {
  const { t, i18n } = useTranslation();
  // An encrypted message never renders its ciphertext: the clear text comes from this device's keys, or a locked
  // placeholder when the key is not here (a new device, or a member added after the message was sent).
  const body = m.e2e ? decrypted ?? null : m.body;
  return (
    <article data-testid={testid} className="card p-3">
      <header className="mb-1 flex flex-wrap items-center gap-2 text-sm">
        <PersonTag name={m.author.display_name} employeeId={m.author.employee_id} />
        <span className="text-xs text-mute">{fmtDateTime(m.created_at, i18n.language)}</span>
        {label && <span className="chip bg-openBg text-openInk">{label}</span>}
      </header>
      {/* Plain text only: line breaks kept, nothing is rendered as HTML. */}
      <div className="whitespace-pre-wrap break-words" dir="auto" data-testid={`${testid}-body`}>
        {body === null ? <span className="flex items-center gap-1 text-mute"><Lock size={14} aria-hidden />{t('e2e.locked')}</span> : body}
      </div>
    </article>
  );
}

function ThreadView({ id }: { id: string }) {
  const { t } = useTranslation();
  const me = useMe(true);
  const q = useThread(id);
  const read = useMarkRead();
  const reply = useReply(id);
  const e2eReply = useE2eReply(id);
  const upgrade = useUpgradeThread();
  const distribute = useDistributeKeys();
  const settings = useE2eSettings();
  const [body, setBody] = useState('');
  const [decrypted, setDecrypted] = useState<Record<string, string>>({});
  const [e2eError, setE2eError] = useState<string | null>(null);
  const [keyWarning, setKeyWarning] = useState(false);
  const [e2eBusy, setE2eBusy] = useState(false);
  // Opening a thread marks it read, once per thread.
  const { mutate: markRead } = read;
  const loaded = q.data?.id;
  useEffect(() => { if (loaded) markRead(loaded); }, [loaded, markRead]);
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
  if (!th) return <LoadingSkeleton rows={3} />;
  const replies = [...th.replies].sort((a, b) => b.created_at.localeCompare(a.created_at)); // newest first, whatever the order of arrival
  const author = { id: me.data?.user.id ?? '', display_name: me.data?.user.display_name ?? '', employee_id: me.data?.user.employee_id ?? null };
  const send = async () => {
    const text = body.trim();
    if (!text) return;
    if (!th.e2e) {
      setBody('');
      reply.mutate({ body: text, author }, { onError: () => setBody(text) }); // the text comes back with the error
      return;
    }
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
      <Link to="/messages" className="btn md:hidden" data-testid="thread-back"><ArrowLeft size={14} className="rtl:rotate-180" />{t('messages.back')}</Link>
      <div>
        <h2 className="flex items-center gap-2 text-xl font-bold" dir="auto" data-testid="thread-title">
          {th.subject}
          {th.e2e && <span className="flex items-center gap-1 text-sm font-semibold text-mute" data-testid="thread-e2e-badge"><Lock size={14} aria-hidden />{t('e2e.badge')}</span>}
        </h2>
        <p className="flex flex-wrap items-center gap-1 text-sm text-mute">{t('messages.between')} {th.participants.map((p, i) => <span key={p.id}>{i > 0 && <span className="me-1">·</span>}<PersonTag name={p.display_name} employeeId={p.employee_id} /></span>)}</p>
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
      <Bubble m={th.original} testid="msg-original" label={t('messages.original')} decrypted={decrypted[th.original.id]} />
      <div className="card p-3" data-testid="reply-box">
        <label htmlFor="reply-body" className="text-sm font-semibold">{t('messages.reply')}</label>
        <textarea id="reply-body" data-testid="reply-body" className="input mt-1 min-h-20" maxLength={BODY_MAX} placeholder={t('messages.reply_placeholder')} value={body} onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }} />
        {th.e2e && <p className="mt-1 text-xs text-mute" data-testid="reply-e2e-note">{t('e2e.composer_note')}</p>}
        {anyReplyError && <p role="alert" data-testid="reply-error" className="mt-1 text-lateInk">{errText(anyReplyError, t)}</p>}
        {e2eError && <p role="alert" data-testid="reply-e2e-error" className="mt-1 text-lateInk">{e2eError}</p>}
        <div className="mt-2 flex justify-end"><button className="btn btn-accent" data-testid="reply-send" disabled={!body.trim() || reply.isPending || e2eReply.isPending || e2eBusy} onClick={() => void send()}><Send size={14} className="rtl:-scale-x-100" />{t('messages.send')}</button></div>
      </div>
      <section aria-label={t('messages.replies')} data-testid="reply-list" className="space-y-2">
        <h3 className="text-sm font-semibold text-mute">{t('messages.replies_newest', { count: replies.length })}</h3>
        {replies.length === 0 && <p className="text-sm text-mute" data-testid="replies-empty">{t('messages.no_replies')}</p>}
        {replies.map((r) => <Bubble key={r.id} m={r} testid={`reply-${r.id}`} decrypted={decrypted[r.id]} />)}
      </section>
    </div>
  );
}

export function NewMessageDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const me = useMe(true);
  const contacts = useMessageContacts();
  const start = useStartThread();
  const startE2e = useE2eStartThread();
  const settings = useE2eSettings();
  const [to, setTo] = useState('');
  const [picked, setPicked] = useState<UserPickerItem[]>([]);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [encrypt, setEncrypt] = useState(false);
  const [e2eBusy, setE2eBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const c = contacts.data;
  const anyone = !!c?.can_message_anyone;
  const options = c ? [...(c.manager ? [{ ...c.manager, rel: 'manager' as const }] : []), ...c.reports.map((r) => ({ ...r, rel: 'report' as const }))] : [];
  // With a single contact (usually the direct manager) it is chosen already.
  const target = anyone ? picked[0]?.id : to || (options.length === 1 ? options[0]!.id : '');
  const none = !!c && !anyone && options.length === 0;
  // The recipient's directory entry (and mine) is what the encrypted start wraps the channel key for.
  const dir = useE2eDirectory(target && me.data ? [target, me.data.user.id] : [], encrypt && !!target && !!settings.data?.enabled);
  const submit = async () => {
    if (!encrypt) {
      start.mutate({ to_user_id: target!, subject: subject.trim(), body }, { onSuccess: (th) => { onClose(); nav(`/messages/${th.id}`); } });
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
        { onSuccess: (th) => { onClose(); nav(`/messages/${th.id}`); } });
    } catch {
      setLocalError(t('e2e.start_failed'));
    } finally {
      setE2eBusy(false);
    }
  };
  return (
    <FormDialog open onClose={onClose} testid="new-message" withReason={false} title={t('messages.new')} submitLabel={t('messages.send')} busy={start.isPending || startE2e.isPending || e2eBusy} disabled={!target || !subject.trim() || !body.trim()}
      error={localError ?? (start.isError ? errText(start.error, t) : startE2e.isError ? errText(startE2e.error, t) : null)}
      onSubmit={() => void submit()}>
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
      {settings.data?.enabled && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="new-message-e2e" checked={encrypt} onChange={(e) => setEncrypt(e.target.checked)} />
          <span className="font-semibold">{t('e2e.encrypt_new')}</span>
          <span className="text-xs text-mute">{t('e2e.encrypt_new_note')}</span>
        </label>
      )}
      <label className="block text-sm font-semibold">{t('messages.subject')}<input className="input mt-1 font-normal" data-testid="new-message-subject" maxLength={SUBJECT_MAX} value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
      <label className="block text-sm font-semibold">{t('messages.body')}<textarea className="input mt-1 min-h-28 font-normal" data-testid="new-message-body" maxLength={BODY_MAX} value={body} onChange={(e) => setBody(e.target.value)} /></label>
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
  const items = (list.data?.items ?? []) as E2eMessageThreadSummary[];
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
