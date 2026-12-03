import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ApiError } from '@/api/client';
import {
  useMailAccount, useMailMarkRead, useMailMessage, useMailMessages, useMailModule, useMailSend,
  useMailShared, useMailSharedClaim, useMailSharedDone, useMailSharedItems, useMailSync,
} from '@/api/mailbox';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * M5 (migration 2200): Mail. The per-employee company mailbox and the shared-inbox queue. The module switch and the
 * rights live in the database: while the module is off the API answers mail_off and this page says so; the account and
 * the shared inboxes are connected in Settings → Mail.
 */
export function Mail() {
  const { t } = useTranslation();
  const mod = useMailModule();
  const account = useMailAccount();
  if (mod.isError && mod.error instanceof ApiError && mod.error.status === 403) return null;
  if (mod.data && !mod.data.enabled) {
    return (
      <section className="card space-y-2 p-4" data-testid="page-mail-off">
        <h1 className="text-lg font-bold">{t('mailbox.title')}</h1>
        <p className="text-sm text-mute">{t('mailbox.off')}</p>
      </section>
    );
  }
  if (account.isError && account.error instanceof ApiError && account.error.problem.code === 'mail_off') {
    return (
      <section className="card space-y-2 p-4" data-testid="page-mail-off">
        <h1 className="text-lg font-bold">{t('mailbox.title')}</h1>
        <p className="text-sm text-mute">{t('mailbox.off')}</p>
      </section>
    );
  }
  if (!account.data && !account.isError) return <QueryFallback queries={[mod, account]} testid="mail-loading" />;
  if (!account.data) {
    return (
      <section className="card space-y-2 p-4" data-testid="page-mail-empty">
        <h1 className="text-lg font-bold">{t('mailbox.title')}</h1>
        <p className="text-sm text-mute">{t('mailbox.noAccount')}</p>
        <Link className="btn w-fit" to="/admin/settings/mail/mailbox" data-testid="mail-connect-link">{t('mailbox.connect')}</Link>
      </section>
    );
  }
  return (
    <div className="space-y-4" data-testid="page-mail">
      <Mailbox account={account.data} />
      <SharedQueue />
    </div>
  );
}

function Mailbox({ account }: { account: { status: string; last_error: string | null; email_address: string } }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [open, setOpen] = useState<string | null>(null);
  const [compose, setCompose] = useState(false);
  const messages = useMailMessages('inbox');
  const sync = useMailSync();
  return (
    <section className="card space-y-3 p-4" data-testid="mail-box">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold">{t('mailbox.title')}</h1>
          <p className="text-sm text-mute" data-testid="mail-account-line">{account.email_address} · {t(`mailbox.status_${account.status}`)}</p>
        </div>
        <div className="flex gap-2">
          <button className="btn" data-testid="mail-sync" disabled={sync.isPending}
            onClick={() => sync.mutate(undefined, { onError: (e) => toast(e.problem.detail ?? e.problem.code), onSuccess: (r) => toast(t('mailbox.synced', { count: r.stored })) })}>
            {t('mailbox.syncNow')}
          </button>
          <button className="btn btn-accent" data-testid="mail-compose" aria-expanded={compose} onClick={() => setCompose((v) => !v)}>{t('mailbox.compose')}</button>
        </div>
      </div>
      {account.status === 'error' && account.last_error && <p role="alert" className="rounded-md bg-waitBg p-2 text-sm text-waitInk" data-testid="mail-last-error">{account.last_error}</p>}
      {compose && <Compose onDone={() => setCompose(false)} />}
      {messages.data && messages.data.length === 0 && <p className="text-sm text-mute" data-testid="mail-empty">{t('mailbox.empty')}</p>}
      <ul className="divide-y divide-line" data-testid="mail-list">
        {(messages.data ?? []).map((m) => (
          <li key={m.id}>
            <button className={`block w-full p-2 text-start hover:bg-hover ${m.is_read ? '' : 'font-bold'}`} data-testid={`mail-row-${m.id}`} onClick={() => setOpen(open === m.id ? null : m.id)}>
              <span className="flex justify-between gap-2 text-sm"><span className="truncate">{m.from_address}</span><span className="text-xs text-mute">{new Date(m.received_at).toLocaleString()}</span></span>
              <span className="block truncate text-sm">{m.subject || t('mailbox.noSubject')}</span>
              <span className="block truncate text-xs text-mute">{m.snippet}</span>
            </button>
            {open === m.id && <Message id={m.id} isRead={m.is_read} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Message({ id, isRead }: { id: string; isRead: boolean }) {
  const q = useMailMessage(id);
  const mark = useMailMarkRead();
  if (q.data && !isRead && !mark.isPending && !mark.isSuccess) mark.mutate({ id, read: true });
  if (!q.data) return <QueryFallback queries={[q]} testid={`mail-message-loading-${id}`} />;
  const m = q.data;
  return (
    <div className="space-y-2 border-t border-line p-3 text-sm" data-testid={`mail-message-${id}`}>
      <p className="text-xs text-mute">{m.from_address} → {(m.to_addresses ?? []).join(', ')}</p>
      {m.body_html ? (
        <iframe sandbox="" title={m.subject} className="h-64 w-full rounded-md border border-line bg-white" srcDoc={m.body_html} data-testid={`mail-body-${id}`} />
      ) : (
        <pre className="whitespace-pre-wrap" data-testid={`mail-body-${id}`}>{m.body_text}</pre>
      )}
      {m.attachments.length > 0 && (
        <ul className="text-xs text-mute" data-testid={`mail-attachments-${id}`}>
          {m.attachments.map((a) => <li key={a.id}>{a.filename} ({Math.ceil(a.size_bytes / 1024)} KB)</li>)}
        </ul>
      )}
    </div>
  );
}

function Compose({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const send = useMailSend();
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  return (
    <form className="space-y-2 rounded-md border border-line p-3" data-testid="mail-compose-form"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate({ to, subject, body_text: text }, { onSuccess: () => { toast(t('mailbox.sent')); onDone(); }, onError: (err) => toast(err.problem.detail ?? err.problem.code) });
      }}>
      <input className="input w-full" data-testid="mail-compose-to" aria-label={t('mailbox.to')} placeholder={t('mailbox.to')} value={to} onChange={(e) => setTo(e.target.value)} required />
      <input className="input w-full" data-testid="mail-compose-subject" aria-label={t('mailbox.subject')} placeholder={t('mailbox.subject')} value={subject} onChange={(e) => setSubject(e.target.value)} required />
      <textarea className="input h-32 w-full" data-testid="mail-compose-body" aria-label={t('mailbox.body')} placeholder={t('mailbox.body')} value={text} onChange={(e) => setText(e.target.value)} required />
      <button className="btn btn-accent" data-testid="mail-compose-send" disabled={send.isPending}>{t('mailbox.send')}</button>
    </form>
  );
}

function SharedQueue() {
  const { t } = useTranslation();
  const toast = useToast();
  const inboxes = useMailShared();
  const [sel, setSel] = useState<string | null>(null);
  const items = useMailSharedItems(sel);
  const claim = useMailSharedClaim();
  const done = useMailSharedDone();
  if (!inboxes.data || inboxes.data.length === 0) return null;
  return (
    <section className="card space-y-3 p-4" data-testid="mail-shared">
      <h2 className="font-bold">{t('mailbox.sharedTitle')}</h2>
      <div className="flex flex-wrap gap-2" data-testid="mail-shared-list">
        {inboxes.data.map((i) => (
          <button key={i.id} className={`btn ${sel === i.id ? 'btn-accent' : ''}`} data-testid={`mail-shared-${i.id}`} onClick={() => setSel(sel === i.id ? null : i.id)}>
            {i.name} <span className="chip ms-1">{i.open_count}</span>
          </button>
        ))}
      </div>
      {sel && items.data && (
        <ul className="divide-y divide-line" data-testid="mail-shared-items">
          {items.data.length === 0 && <p className="text-sm text-mute">{t('mailbox.sharedEmpty')}</p>}
          {items.data.map((it) => (
            <li key={it.id} className="space-y-1 p-2 text-sm" data-testid={`mail-shared-item-${it.id}`}>
              <p className="flex justify-between gap-2"><span className="font-bold">{it.subject || t('mailbox.noSubject')}</span><span className="chip">{t(`mailbox.state_${it.state}`)}</span></p>
              <p className="text-xs text-mute">{it.from_address} · {new Date(it.received_at).toLocaleString()}</p>
              <p className="whitespace-pre-wrap">{it.body_text}</p>
              <div className="flex gap-2">
                {it.state === 'open' && (
                  <button className="btn" data-testid={`mail-claim-${it.id}`} disabled={claim.isPending}
                    onClick={() => claim.mutate(it.id, { onError: (e) => toast(e.problem.detail ?? e.problem.code) })}>{t('mailbox.claim')}</button>
                )}
                {it.state !== 'done' && (
                  <button className="btn" data-testid={`mail-done-${it.id}`} disabled={done.isPending}
                    onClick={() => done.mutate({ id: it.id, note: '' }, { onError: (e) => toast(e.problem.detail ?? e.problem.code) })}>{t('mailbox.done')}</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
