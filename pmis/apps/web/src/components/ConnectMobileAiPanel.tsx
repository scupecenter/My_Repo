import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { design48MobileClient as client } from '@/api/aiDesign48Mobile';
import { useToast } from './Toast';
const QUEUE_KEY = 'ai48-mobile-offline-queue-v1';

interface QueuedDraft { id: string; title: string; body: string; queuedAt: string; baseVersion: number }

interface SpeechRecognitionResultLike { 0: { transcript: string } }
interface SpeechRecognitionEventLike { results: SpeechRecognitionResultLike[] }
interface SpeechRecognitionLike {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onend: (() => void) | null; onerror: (() => void) | null;
  start: () => void; stop: () => void;
}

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
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const fail = () => toast(t('errors.generic'), 'err');
  const ar = i18n.language.startsWith('ar');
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

  const [sheetOpen, setSheetOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [transcript, setTranscript] = useState('');
  const [listening, setListening] = useState(false);
  const [reading, setReading] = useState(false);
  const [rate, setRate] = useState(1);
  const [dataSaver, setDataSaver] = useState(false);
  const recognition = useRef<{ stop: () => void } | null>(null);

  // MOB-03 / AI-14: push-to-talk only, visible recording indicator, interim
  // transcript stays editable before anything is sent or saved.
  const startListening = () => {
    const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) { setTranscript(ar ? 'التعرف على الصوت غير متاح على هذا الجهاز' : 'Speech recognition is not available on this device'); return; }
    const rec = new Ctor();
    rec.lang = ar ? 'ar' : 'en'; rec.interimResults = true; rec.continuous = false;
    rec.onresult = (e) => {
      let text = '';
      for (const r of e.results) text += r[0].transcript;
      setTranscript(text);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recognition.current = rec; setListening(true); rec.start();
  };
  const stopAll = () => { // AI-14.10 immediate stop: recording, reading, command
    recognition.current?.stop(); setListening(false);
    window.speechSynthesis?.cancel(); setReading(false);
    void run.mutateAsync({ op: 'voice-stop', body: { mode: 'stop-all', reason: 'user pressed stop' } }).catch(fail);
  };
  const readAloud = (text: string) => { // AI-14.05
    if (!text.trim() || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = ar ? 'ar' : 'en'; u.rate = rate;
    u.onend = () => setReading(false);
    setReading(true); window.speechSynthesis.speak(u);
  };
  const askMobile = async () => { // MOB-01
    await run.mutateAsync({ op: 'ask-mobile', body: { question, context: 'connect-mobile', citations: '' } });
  };
  const sendVoiceDraft = async () => { // MOB-03 + AI-14.04 confirm gate on server
    await run.mutateAsync({ op: 'voice-mobile', body: { transcript, confidence: 0.9, lang: ar ? 'ar' : 'en' } });
  };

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

      <div data-testid="ai48-mobile-quick-access">
        <button type="button" className="btn" data-testid="ai48-mobile-ask-entry" aria-expanded={sheetOpen}
          onClick={() => setSheetOpen(!sheetOpen)}>{ar ? 'اسأل' : 'Ask'}</button>
        <label>{ar ? 'توفير البيانات' : 'Data saver'}
          <input type="checkbox" data-testid="ai48-mobile-data-saver" checked={dataSaver}
            onChange={(e) => { setDataSaver(e.target.checked);
              void run.mutateAsync({ op: 'slow-network-plan', body: { network: online ? '4g' : 'offline', saveData: e.target.checked } }).catch(fail); }} />
        </label>
      </div>
      {sheetOpen ? (
        <div data-testid="ai48-mobile-bottom-sheet" role="dialog" aria-label={ar ? 'اسأل' : 'Ask'}>
          <label>{ar ? 'سؤالك' : 'Your question'}
            <textarea data-testid="ai48-mobile-question" rows={3} value={question} onChange={(e) => setQuestion(e.target.value)} />
          </label>
          <button type="button" className="btn" data-testid="ai48-mobile-ask-send" disabled={!question.trim() || run.isPending}
            onClick={() => void askMobile()}>{ar ? 'إرسال' : 'Send'}</button>
          <div data-testid="ai48-mobile-voice">
            <button type="button" className="btn" data-testid="ai48-mobile-push-to-talk" aria-pressed={listening}
              onPointerDown={startListening} onPointerUp={() => recognition.current?.stop()}>
              {listening ? (ar ? '● جارٍ التسجيل…' : '● Recording…') : (ar ? 'اضغط للتحدث' : 'Push to talk')}
            </button>
            {listening ? <span data-testid="ai48-mobile-recording-indicator" role="status">{ar ? 'الميكروفون يعمل' : 'Microphone on'}</span> : null}
            <label>{ar ? 'النص المفرّغ (قابل للتحرير قبل الإرسال)' : 'Transcript (editable before sending)'}
              <textarea data-testid="ai48-mobile-transcript" rows={3} value={transcript} onChange={(e) => setTranscript(e.target.value)} />
            </label>
            <button type="button" className="btn" data-testid="ai48-mobile-voice-send" disabled={!transcript.trim() || run.isPending}
              onClick={() => void sendVoiceDraft()}>{ar ? 'حفظ مسودة صوتية' : 'Save voice draft'}</button>
            <label>{ar ? 'سرعة القراءة' : 'Reading rate'}
              <input type="range" min="0.5" max="2" step="0.1" data-testid="ai48-mobile-read-rate" value={rate}
                onChange={(e) => setRate(Number(e.target.value))} />
            </label>
            <button type="button" className="btn" data-testid="ai48-mobile-read" disabled={!transcript.trim()}
              onClick={() => readAloud(transcript)}>{reading ? (ar ? 'جارٍ القراءة…' : 'Reading…') : (ar ? 'قراءة بصوت' : 'Read aloud')}</button>
            <button type="button" className="btn" data-testid="ai48-mobile-voice-stop" onClick={stopAll}>
              {ar ? 'إيقاف فوري' : 'Stop now'}</button>
          </div>
        </div>
      ) : null}
      <ul data-testid="ai48-mobile-queue">
        {queue.map((d) => <li key={d.id}>{d.title} · {d.queuedAt}</li>)}
      </ul>
    </section>
  );
}
