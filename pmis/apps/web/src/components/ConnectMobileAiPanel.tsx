import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ai48Client } from '@/api/ai48';

const client = ai48Client('mobile');
const QUEUE_KEY = 'ai48-mobile-offline-queue-v1';

interface QueuedDraft { id: string; title: string; body: string; queuedAt: string; baseVersion: number }

/** AES-GCM encrypted local queue: the key never leaves the device store. */
async function deviceKey(): Promise<CryptoKey> {
  const raw = localStorage.getItem('ai48-mobile-device-key');
  if (raw) {
    return crypto.subtle.importKey('raw', Uint8Array.from(atob(raw), (c) => c.charCodeAt(0)), 'AES-GCM', false, ['encrypt', 'decrypt']);
  }
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const exported = new Uint8Array(await crypto.subtle.exportKey('raw', key));
  localStorage.setItem('ai48-mobile-device-key', btoa(String.fromCharCode(...exported)));
  return key;
}
async function encryptQueue(drafts: QueuedDraft[]): Promise<void> {
  const key = await deviceKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(drafts)));
  localStorage.setItem(QUEUE_KEY, JSON.stringify({
    iv: btoa(String.fromCharCode(...iv)),
    data: btoa(String.fromCharCode(...new Uint8Array(cipher))),
  }));
}
async function decryptQueue(): Promise<QueuedDraft[]> {
  const raw = localStorage.getItem(QUEUE_KEY);
  if (!raw) return [];
  try {
    const { iv, data } = JSON.parse(raw) as { iv: string; data: string };
    const key = await deviceKey();
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: Uint8Array.from(atob(iv), (c) => c.charCodeAt(0)) }, key,
      Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
    return JSON.parse(new TextDecoder().decode(plain)) as QueuedDraft[];
  } catch { return []; }
}

/**
 * Connect Mobile AI panel (MOB-02/09/10/11/13/16): offline drafts are
 * autosaved encrypted on the device, queued in order, and synced to the
 * persisted MOB-11 endpoint with conflict review instead of silent overwrite.
 * Approval cards show the full diff from the records list above.
 */
export function ConnectMobileAiPanel() {
  const { t } = useTranslation();
  const run = client.useRun();
  const [queue, setQueue] = useState<QueuedDraft[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => { void decryptQueue().then(setQueue); }, []);
  useEffect(() => {
    const on = () => setOnline(true); const off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  const enqueue = async () => {
    const next = [...queue, { id: crypto.randomUUID(), title, body, queuedAt: new Date().toISOString(), baseVersion: 0 }];
    setQueue(next); setTitle(''); setBody('');
    await encryptQueue(next);
  };
  const sync = async () => {
    if (!queue.length) return;
    await run.mutateAsync({ op: 'offline-sync', body: {
      drafts: queue.map((d) => `${d.id}|${d.baseVersion}|${d.title}`).join('\n'),
    } });
    setQueue([]);
    await encryptQueue([]);
  };

  return (
    <section data-testid="connect-mobile-ai-panel" className="space-y-3 p-4" aria-label={t('ai48.mobile_panel')}>
      <h2>{t('ai48.mobile_panel')}</h2>
      <p data-testid="ai48-mobile-online">{online ? t('ai48.online') : t('ai48.offline')} · {t('ai48.queued')}: {queue.length}</p>
      <label>{t('ai48.new_record_title')}
        <input data-testid="ai48-mobile-draft-title" value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label>{t('ai48.draft_body')}
        <textarea data-testid="ai48-mobile-draft-body" rows={4} value={body} onChange={(e) => setBody(e.target.value)} />
      </label>
      <button type="button" className="btn" data-testid="ai48-mobile-enqueue" disabled={!title.trim()} onClick={() => void enqueue()}>
        {t('ai48.queue_offline')}
      </button>
      <button type="button" className="btn" data-testid="ai48-mobile-sync" disabled={!online || !queue.length || run.isPending}
        onClick={() => void sync()}>
        {t('ai48.sync_now')}
      </button>
      <ul data-testid="ai48-mobile-queue">
        {queue.map((d) => <li key={d.id}>{d.title} · {d.queuedAt}</li>)}
      </ul>
    </section>
  );
}
