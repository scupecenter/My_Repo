import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAddVoiceNote, useSetTranscript, useVoiceNotes, useWithdrawVoiceNote, voiceAudioUrl, type VoiceNote, type VoiceNotes as VoiceNotesData, type VoiceTarget } from '@/api/voice';
import { errText, FormDialog } from './FormDialog';
import { useAiTranscribe } from '@/api/ai';
import { useToast } from './Toast';

const fmt = (ms: number): string => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
const recorderOk = (): boolean => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';

/**
 * Voice notes (M-VN, setting voice.config, contract 0.15.2520) on a site, a task or a snag. Nothing shows while the switch is off and there are no notes. A person with the edit
 * right records (the microphone, or the phone recorder when the browser cannot), listens to the take, then saves or discards it. The transcript is typed by a person; nothing is sent to any service.
 */
export function VoiceNotes({ targetType, targetId }: { targetType: VoiceTarget; targetId: string }) {
  const { t } = useTranslation();
  const q = useVoiceNotes(targetType, targetId);
  if (!q.data) return null;
  const d = q.data;
  if (!d.enabled && d.items.length === 0) return null;
  return (
    <section className="mt-3 rounded-md border border-line p-3" data-testid={`voice-${targetType}-${targetId}`}>
      <h3 className="text-sm font-bold">{t('voice.title')}</h3>
      {d.enabled && d.can_add && <Recorder type={targetType} id={targetId} maxSeconds={d.max_seconds} />}
      {d.enabled && (d.dictation_enabled || d.commands_enabled || d.tts_enabled) && <VoiceAssistant d={d} targetType={targetType} targetId={targetId} />}
      <ul className="mt-2 space-y-2" data-testid="voice-list">
        {d.items.map((n) => <Note key={n.id} n={n} canEdit={d.can_add} transcriptOn={d.transcript} />)}
        {d.items.length === 0 && <li className="text-sm text-mute" data-testid="voice-empty">{t('voice.none')}</li>}
      </ul>
    </section>
  );
}

function Recorder({ type, id, maxSeconds }: { type: VoiceTarget; id: string; maxSeconds: number }) {
  const { t } = useTranslation();
  const toast = useToast();
  const add = useAddVoiceNote();
  const [state, setState] = useState<'idle' | 'recording' | 'review'>('idle');
  const [secs, setSecs] = useState(0);
  const [take, setTake] = useState<{ blob: Blob; ms: number; url: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const started = useRef(0);
  const timer = useRef<number | null>(null);
  const key = useRef(crypto.randomUUID()); // one key per take: a retry after a lost answer stores it once
  const stopTimer = () => { if (timer.current !== null) { window.clearInterval(timer.current); timer.current = null; } };
  useEffect(() => () => { stopTimer(); rec.current?.stream.getTracks().forEach((x) => x.stop()); }, []);
  useEffect(() => () => { if (take) URL.revokeObjectURL(take.url); }, [take]);

  const start = async () => {
    setErr(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      chunks.current = [];
      r.ondataavailable = (e) => { if (e.data.size > 0) chunks.current.push(e.data); };
      r.onstop = () => {
        stream.getTracks().forEach((x) => x.stop());
        stopTimer();
        const ms = Date.now() - started.current;
        const blob = new Blob(chunks.current, { type: r.mimeType || 'audio/webm' });
        key.current = crypto.randomUUID();
        setTake({ blob, ms, url: URL.createObjectURL(blob) });
        setState('review');
      };
      rec.current = r;
      started.current = Date.now();
      setSecs(0);
      r.start();
      setState('recording');
      timer.current = window.setInterval(() => {
        const s = Math.floor((Date.now() - started.current) / 1000);
        setSecs(s);
        if (s >= maxSeconds && r.state === 'recording') r.stop();
      }, 250);
    } catch {
      setErr(t('voice.mic_denied'));
    }
  };
  const stop = () => { if (rec.current?.state === 'recording') rec.current.stop(); };
  const discard = () => { setTake(null); setState('idle'); setErr(null); };
  const save = () => {
    if (!take) return;
    add.mutate({ type, id, blob: take.blob, duration_ms: Math.max(take.ms, 600), key: key.current }, {
      onSuccess: () => { toast(t('voice.saved')); setTake(null); setState('idle'); },
      onError: (e) => setErr(errText(e, t)),
    });
  };
  // A browser that cannot record: the phone's own recorder through a file field. The length is read from the file.
  const pick = (f: File | undefined) => {
    if (!f) return;
    const url = URL.createObjectURL(f);
    const a = new Audio();
    a.preload = 'metadata';
    a.onloadedmetadata = () => {
      const ms = Number.isFinite(a.duration) ? Math.round(a.duration * 1000) : 0;
      if (ms < 500 || ms > maxSeconds * 1000) setErr(ms < 500 ? t('voice.unreadable') : t('voice.too_long', { n: maxSeconds }));
      else { key.current = crypto.randomUUID(); setTake({ blob: f, ms, url }); setState('review'); setErr(null); }
    };
    a.onerror = () => setErr(t('voice.unreadable'));
    a.src = url;
  };

  return (
    <div className="mt-2 space-y-2" data-testid="voice-recorder">
      {state === 'idle' && (recorderOk()
        ? <button type="button" className="btn" data-testid="voice-record" onClick={() => void start()}>{t('voice.record')}</button>
        : <label className="btn cursor-pointer text-sm" data-testid="voice-pick-label">{t('voice.record_phone')}<input type="file" accept="audio/*" capture className="sr-only" data-testid="voice-pick" onChange={(e) => pick(e.target.files?.[0])} /></label>)}
      {state === 'recording' && (
        <div className="flex items-center gap-3">
          <span className="chip bg-lateBg text-lateInk" data-testid="voice-timer" aria-live="polite">{t('voice.recording')} {fmt(secs * 1000)} / {fmt(maxSeconds * 1000)}</span>
          <button type="button" className="btn btn-accent" data-testid="voice-stop" onClick={stop}>{t('voice.stop')}</button>
        </div>
      )}
      {state === 'review' && take && (
        <div className="space-y-2" data-testid="voice-review">
          <audio controls src={take.url} className="w-full" />
          <div className="flex items-center gap-2 text-sm"><span>{fmt(take.ms)}</span>
            <button type="button" className="btn btn-accent" data-testid="voice-save" disabled={add.isPending} onClick={save}>{t('voice.save')}</button>
            <button type="button" className="btn" data-testid="voice-discard" disabled={add.isPending} onClick={discard}>{t('voice.discard')}</button>
          </div>
        </div>
      )}
      {err && <p className="text-sm text-lateInk" role="alert" data-testid="voice-error">{err}</p>}
    </div>
  );
}

function Note({ n, canEdit, transcriptOn }: { n: VoiceNote; canEdit: boolean; transcriptOn: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const setT = useSetTranscript();
  const aiTranscribe = useAiTranscribe();
  const wd = useWithdrawVoiceNote();
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState(n.transcript ?? '');
  const [ask, setAsk] = useState(false);
  return (
    <li className="rounded-md bg-card2 p-2 text-sm" data-testid={`voice-note-${n.id}`}>
      <div className="flex flex-wrap items-center gap-2 text-xs text-mute"><span>{n.author_name ?? ''}</span><span>{new Date(n.created_at).toLocaleString()}</span><span>{fmt(n.duration_ms)}</span></div>
      <audio controls preload="none" src={voiceAudioUrl(n.id)} className="mt-1 w-full" data-testid={`voice-audio-${n.id}`} />
      {!edit && n.transcript && <p className="mt-1 whitespace-pre-wrap" data-testid={`voice-transcript-${n.id}`}>{n.transcript}</p>}
      {edit && (
        <div className="mt-1 space-y-1">
          <textarea className="input block w-full" rows={3} maxLength={4000} data-testid={`voice-transcript-input-${n.id}`} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex gap-2">
            <button type="button" className="btn btn-accent" data-testid={`voice-transcript-save-${n.id}`} disabled={setT.isPending}
              onClick={() => setT.mutate({ id: n.id, text: text.trim() === '' ? null : text }, { onSuccess: () => setEdit(false) })}>{t('common.save')}</button>
            <button type="button" className="btn" onClick={() => { setEdit(false); setText(n.transcript ?? ''); }}>{t('common.cancel')}</button>
          </div>
          {setT.isError && <p className="text-lateInk" role="alert">{errText(setT.error, t)}</p>}
        </div>
      )}
      <div className="mt-1 flex gap-3 text-xs">
        {canEdit && transcriptOn && !edit && <button type="button" className="underline" data-testid={`voice-transcript-edit-${n.id}`} onClick={() => setEdit(true)}>{n.transcript ? t('voice.edit_transcript') : t('voice.add_transcript')}</button>}
        {canEdit && transcriptOn && !edit && (
          <button type="button" className="underline" data-testid={`voice-ai-transcribe-${n.id}`} disabled={aiTranscribe.isPending}
            onClick={() => {
              void fetch(voiceAudioUrl(n.id), { credentials: 'include' })
                .then((r) => { if (!r.ok) throw new Error('audio'); return r.arrayBuffer(); })
                .then((buf) => {
                  const bytes = new Uint8Array(buf); let bin = '';
                  for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
                  aiTranscribe.mutate(
                    { audio_base64: btoa(bin), file_name: 'note', content_type: n.mime_type, voice_note_id: n.id },
                    { onSuccess: () => toast(t('aiset.speech_saved')), onError: (e) => toast(errText(e, t)) });
                })
                .catch(() => toast(t('aiset.speech_failed')));
            }}>{t('aiset.speech_save_note')}</button>
        )}
        {n.mine && <button type="button" className="underline" data-testid={`voice-withdraw-${n.id}`} onClick={() => setAsk(true)}>{t('voice.withdraw')}</button>}
      </div>
      {ask && (
        <FormDialog open onClose={() => setAsk(false)} testid={`voice-withdraw-dialog-${n.id}`} title={t('voice.withdraw')} busy={wd.isPending} error={wd.isError ? errText(wd.error, t) : null}
          onSubmit={(reason) => wd.mutate({ id: n.id, reason }, { onSuccess: () => { toast(t('voice.withdrawn')); setAsk(false); } })} />
      )}
    </li>
  );
}

/** AI-14 voice assistant over the same Ask door: push-to-talk dictation (Arabic/English, editable before anything
 *  happens, raw audio never stored by this panel), a confirmed Ask command, and read-aloud with stop. No action
 *  runs without the explicit confirm button; while the emergency stop is on the server reports all three off.
 *  The provider setting is honoured fail-closed: dictation is off by default, and only 'browser'
 *  recognises, by the admin's explicit choice; the browser's speech recogniser may send audio to the
 *  browser vendor's service for recognition. 'local'/'external' have no engine configured in this
 *  installation, so dictation is unavailable and audio is never silently rerouted to the browser recogniser. Raw dictation
 *  audio is never stored by this panel whatever raw_retention_days says: that retention can only apply to
 *  a configured local/external engine, and none is configured. */
function VoiceAssistant({ d, targetType, targetId }: { d: VoiceNotesData; targetType: VoiceTarget; targetId: string }) {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [lowConfidence, setLowConfidence] = useState(false);
  const [reading, setReading] = useState<'idle' | 'speaking' | 'paused'>('idle');
  const [confirming, setConfirming] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const recRef = useRef<{ stop: () => void } | null>(null);
  const lang = d.language === 'ar' ? (d.dialect || 'ar-LY') : d.language === 'en' ? 'en-GB' : i18n.language === 'ar' ? (d.dialect || 'ar-LY') : 'en-GB';
  const provider = d.provider ?? 'browser';
  const rawDays = d.raw_retention_days ?? 0;
  const dictate = () => {
    setErr(null);
    if (provider !== 'browser') { setErr(t('voice.provider_unavailable')); return; }
    const w = window as unknown as { SpeechRecognition?: new () => Record<string, unknown>; webkitSpeechRecognition?: new () => Record<string, unknown> };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) { setErr(t('voice.dictation_unsupported')); return; }
    const r = new Ctor() as { lang: string; interimResults: boolean; start: () => void; stop: () => void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string; confidence?: number }> & { isFinal?: boolean }> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null };
    r.lang = lang; r.interimResults = true;
    setInterim(''); setLowConfidence(false);
    r.onresult = (e) => {
      let interimText = '';
      for (let i = 0; i < e.results.length; i += 1) {
        const alt = e.results[i]?.[0];
        if (!alt?.transcript) continue;
        if (e.results[i]?.isFinal) {
          const said = alt.transcript;
          setText((prev) => (prev ? `${prev} ${said}` : said));
          setConfirming(false);
          if (typeof alt.confidence === 'number' && alt.confidence > 0 && alt.confidence < 0.6) setLowConfidence(true);
        } else interimText += alt.transcript;
      }
      setInterim(interimText);
    };
    r.onend = () => { setListening(false); setInterim(''); };
    r.onerror = () => { setListening(false); setInterim(''); setErr(t('voice.mic_denied')); };
    recRef.current = r; setListening(true); r.start();
  };
  const readAloud = () => {
    if (!text.trim() || typeof speechSynthesis === 'undefined') return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.trim());
    u.lang = lang; u.rate = Math.min(1.5, Math.max(0.75, d.tts_rate ?? 1));
    u.onend = () => setReading('idle');
    u.onerror = () => setReading('idle');
    setReading('speaking');
    speechSynthesis.speak(u);
  };
  const pauseReading = () => {
    if (typeof speechSynthesis === 'undefined') return;
    if (reading === 'speaking') { speechSynthesis.pause(); setReading('paused'); }
    else if (reading === 'paused') { speechSynthesis.resume(); setReading('speaking'); }
  };
  return (
    <div className="mt-2 space-y-2 rounded-md border border-line p-2" data-testid="voice-assistant">
      <p className="text-xs text-mute" data-testid="voice-raw-note">{rawDays === 0 ? t('voice.raw_zero_note') : t('voice.raw_kept_note', { n: rawDays })}</p>
      <textarea className="input w-full" data-testid="voice-dictation-text" rows={2} maxLength={2000} value={text}
        placeholder={t('voice.dictation_placeholder')} onChange={(e) => { setText(e.target.value); setConfirming(false); }} />
      <div className="flex flex-wrap gap-2">
        {d.dictation_enabled && provider !== 'browser' && <p role="status" className="text-xs text-mute" data-testid="voice-provider-unavailable">{t('voice.provider_unavailable')}</p>}
        {d.dictation_enabled && provider === 'browser' && (listening
          ? <button type="button" className="btn btn-sm" data-testid="voice-dictate-stop" onClick={() => recRef.current?.stop()}>{t('voice.stop')}</button>
          : <button type="button" className="btn btn-sm" data-testid="voice-dictate" onClick={dictate}>{t('voice.dictate')}</button>)}
        {d.tts_enabled && <button type="button" className="btn btn-sm" data-testid="voice-read" disabled={!text.trim()} onClick={readAloud}>{t('voice.read_aloud')}</button>}
        {d.tts_enabled && reading !== 'idle' && <button type="button" className="btn btn-sm" data-testid="voice-read-pause" onClick={pauseReading}>{reading === 'paused' ? t('voice.read_resume') : t('voice.read_pause')}</button>}
        {d.tts_enabled && <button type="button" className="btn btn-sm" data-testid="voice-read-stop" onClick={() => { if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel(); setReading('idle'); }}>{t('voice.read_stop')}</button>}
        {d.commands_enabled && !confirming && <button type="button" className="btn btn-sm btn-accent" data-testid="voice-ask" disabled={!text.trim()} onClick={() => setConfirming(true)}>{t('voice.ask_confirm_first')}</button>}
        {d.commands_enabled && confirming && <button type="button" className="btn btn-sm btn-accent" data-testid="voice-ask-confirm" onClick={() => { window.dispatchEvent(new CustomEvent('ask:open', { detail: { question: text.trim(), surface: 'records', entity: { kind: targetType, id: targetId } } })); setConfirming(false); }}>{t('voice.ask_confirm')}</button>}
        {d.commands_enabled && confirming && <button type="button" className="btn btn-sm" data-testid="voice-ask-cancel" onClick={() => setConfirming(false)}>{t('common.cancel')}</button>}
      </div>
      {listening && <p role="status" className="text-xs text-mute" data-testid="voice-listening">{t('voice.recording')}{interim ? ` - ${interim}` : ''}</p>}
      {lowConfidence && <p role="alert" className="text-xs text-lateInk" data-testid="voice-low-confidence">{t('voice.low_confidence')}</p>}
      {confirming && <p className="text-xs text-mute" data-testid="voice-ask-impact">{t('voice.ask_impact_note')}</p>}
      {err && <p role="alert" className="text-xs text-lateInk">{err}</p>}
    </div>
  );
}
