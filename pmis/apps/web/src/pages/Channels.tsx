import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useChannelMessages, useChannels, useEndCall, useJoinChannel, usePostMessage, useSaveChannel, useStartCall, type CallSession, type Channel } from '@/api/collab';
import { QueryFallback } from '@/components/States';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Chat channels and calls (FT-41, migration 8060). Public channels anyone can join, private ones by membership; threaded messages. A call is only a session
 * record with a link the starter pastes (https): no call provider is contacted by the app, and the Calls switch in Settings is OFF until a System Admin turns it on.
 */
export function Channels() {
  const { t } = useTranslation();
  const q = useChannels();
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', topic: '', visibility: 'public' as 'public' | 'private' });
  const save = useSaveChannel();
  const join = useJoinChannel();
  const toast = useToast();
  if (!q.data) return <section className="card p-4" data-testid="page-channels"><QueryFallback queries={[q]} testid="channels-loading" /></section>;
  const cur = q.data.find((c) => c.id === open) ?? null;
  const valid = /^[a-z0-9][a-z0-9-]{0,79}$/.test(form.name);
  return (
    <section className="grid gap-4 md:grid-cols-[18rem_1fr]" data-testid="page-channels">
      <UnsavedGuard scope="inline" dirty={!!(form.name || form.topic)} label={t('channels.create')} />
      <aside className="card space-y-3 p-4">
        <h2 className="font-bold">{t('channels.title')}</h2>
        {q.data.length === 0 && <p className="text-sm text-mute" data-testid="channels-empty">{t('channels.empty')}</p>}
        <ul className="space-y-1">
          {q.data.map((c) => (
            <li key={c.id}>
              <button className={`w-full rounded px-2 py-1 text-start ${c.id === open ? 'bg-accent/10' : ''}`} data-testid={`channel-${c.name}`} onClick={() => setOpen(c.id)}>
                #{c.name}{c.visibility === 'private' ? ` · ${t('channels.private')}` : ''}{c.member ? '' : ` · ${t('channels.not_member')}`}
              </button>
            </li>
          ))}
        </ul>
        <div className="space-y-2 border-t border-line pt-2" data-testid="channel-form">
          <input className="input w-full" aria-label={t('channels.name')} placeholder={t('channels.name')} data-testid="channel-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className="input w-full" aria-label={t('channels.topic')} placeholder={t('channels.topic')} value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} />
          <select className="input" aria-label={t('channels.visibility')} value={form.visibility} onChange={(e) => setForm({ ...form, visibility: e.target.value as 'public' | 'private' })}>
            <option value="public">{t('channels.public')}</option><option value="private">{t('channels.private')}</option>
          </select>
          {form.name && !valid && <p className="text-xs text-danger" role="alert">{t('channels.name_rule')}</p>}
          <button className="btn btn-accent" data-testid="channel-create" disabled={!valid || save.isPending}
            onClick={() => save.mutate({ ...form, reason: t('channels.create_reason') }, { onSuccess: () => { setForm({ name: '', topic: '', visibility: 'public' }); toast(t('channels.created')); } })}>{t('channels.create')}</button>
          {save.isError && <p className="text-xs text-danger" role="alert">{errText(save.error, t)}</p>}
        </div>
      </aside>
      {cur ? <Room ch={cur} onJoin={() => join.mutate(cur.id)} joining={join.isPending} /> : <div className="card p-4 text-mute" data-testid="channels-pick">{t('channels.pick')}</div>}
    </section>
  );
}

function Room({ ch, onJoin, joining }: { ch: Channel; onJoin: () => void; joining: boolean }) {
  const { t } = useTranslation();
  const msgs = useChannelMessages(ch.member ? ch.id : null);
  const post = usePostMessage(ch.id);
  const [text, setText] = useState('');
  const [reply, setReply] = useState<string | undefined>();
  return (
    <div className="card space-y-3 p-4" data-testid="channel-room">
      <UnsavedGuard scope="composers" dirty={!!text.trim()} label={t('channels.message')} />
      <header>
        <h3 className="font-bold">#{ch.name}</h3>
        {ch.topic && <p className="text-sm text-mute">{ch.topic}</p>}
      </header>
      {!ch.member ? (
        <button className="btn btn-accent" data-testid="channel-join" disabled={joining || ch.visibility === 'private'} onClick={onJoin}>{t('channels.join')}</button>
      ) : (
        <>
          <ul className="space-y-1" data-testid="channel-messages">
            {(msgs.data ?? []).map((m) => (
              <li key={m.id} className={m.parent_id ? 'ms-6 text-sm' : ''} data-testid={`msg-${m.id}`}>
                {m.body} <button className="text-xs text-accent" onClick={() => setReply(m.id)}>{t('channels.reply')}</button>
              </li>
            ))}
            {msgs.data?.length === 0 && <li className="text-sm text-mute">{t('channels.no_messages')}</li>}
          </ul>
          {reply && <p className="text-xs text-mute">{t('channels.replying')} <button className="text-accent" onClick={() => setReply(undefined)}>{t('channels.cancel')}</button></p>}
          <div className="flex gap-2">
            <input className="input flex-1" aria-label={t('channels.message')} placeholder={t('channels.message')} data-testid="channel-text" value={text} onChange={(e) => setText(e.target.value)} />
            <button className="btn btn-accent" data-testid="channel-send" disabled={!text.trim() || post.isPending}
              onClick={() => post.mutate({ body: text.trim(), parent_id: reply }, { onSuccess: () => { setText(''); setReply(undefined); } })}>{t('channels.send')}</button>
          </div>
          {post.isError && <p className="text-xs text-danger" role="alert">{errText(post.error, t)}</p>}
          <Call ch={ch} />
        </>
      )}
    </div>
  );
}

function Call({ ch }: { ch: Channel }) {
  const { t } = useTranslation();
  const start = useStartCall(ch.id);
  const end = useEndCall();
  const [provider, setProvider] = useState('');
  const [url, setUrl] = useState('');
  const [call, setCall] = useState<CallSession | null>(null);
  const urlOk = url === '' || /^https:\/\/\S+$/.test(url);
  return (
    <div className="space-y-2 border-t border-line pt-2" data-testid="channel-call">
      <h4 className="text-sm font-semibold">{t('channels.call')}</h4>
      <p className="text-xs text-mute">{t('channels.call_note')}</p>
      {call && call.status !== 'ended' ? (
        <div className="flex flex-wrap items-center gap-2">
          {call.join_url && <a className="btn" href={call.join_url} target="_blank" rel="noreferrer" data-testid="call-join">{t('channels.call_join')}</a>}
          <button className="btn" data-testid="call-end" disabled={end.isPending} onClick={() => end.mutate({ id: call.id, reason: t('channels.call_end_reason') }, { onSuccess: () => setCall(null) })}>{t('channels.call_end')}</button>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <input className="input" aria-label={t('channels.call_provider')} placeholder={t('channels.call_provider')} data-testid="call-provider" value={provider} onChange={(e) => setProvider(e.target.value)} />
          <input className="input" aria-label={t('channels.call_url')} placeholder="https://" data-testid="call-url" value={url} onChange={(e) => setUrl(e.target.value)} />
          <button className="btn" data-testid="call-start" disabled={!provider.trim() || !urlOk || start.isPending}
            onClick={() => start.mutate({ provider: provider.trim(), join_url: url || undefined, reason: t('channels.call_start_reason') }, { onSuccess: (c) => setCall(c) })}>{t('channels.call_start')}</button>
        </div>
      )}
      {start.isError && <p className="text-xs text-danger" role="alert" data-testid="call-error">{errText(start.error, t)}</p>}
    </div>
  );
}
