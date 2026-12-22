import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTranscribeVoice, useTranslateVoice, useVoiceMeetingRuntime } from '@/api/activation';

/**
 * In-meeting voice controls (item 21): live captions, live translation and
 * transcription, switched per participant over the admin's provider settings.
 * The browser provider recognises speech on this device; a server provider
 * records short chunks and sends them to the configured transcription door,
 * and caption lines go through the configured translation door.
 */
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null; start: () => void; stop: () => void;
};

export function MeetingVoiceControls() {
  const { t } = useTranslation();
  const runtime = useVoiceMeetingRuntime();
  const transcribe = useTranscribeVoice();
  const translate = useTranslateVoice();
  const [captions, setCaptions] = useState(true);
  const [translation, setTranslation] = useState(true);
  const [transcription, setTranscription] = useState(true);
  const [target, setTarget] = useState('');
  const [listening, setListening] = useState(false);
  const [caption, setCaption] = useState('');
  const [translated, setTranslated] = useState('');
  const [lines, setLines] = useState<string[]>([]);
  const stopRef = useRef<(() => void) | null>(null);
  const cfg = runtime.data;
  const targets = cfg?.target_languages ?? [];
  const effectiveTarget = target || targets[0] || '';

  useEffect(() => () => { stopRef.current?.(); }, []);

  if (!cfg) return null;
  if (!cfg.enabled) {
    return (
      <div className="rounded border border-border p-3" data-testid="meet-voice-off">
        <h4 className="mb-1 text-sm font-semibold">{t('meet.voice_title')}</h4>
        <p className="text-sm text-mute">{t('meet.voice_off')}</p>
      </div>
    );
  }

  const onText = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    if (captions && cfg.captions_enabled) setCaption(clean);
    if (transcription && cfg.transcription_enabled) setLines((l) => [...l.slice(-49), clean]);
    if (translation && cfg.translation_enabled && effectiveTarget && cfg.provider !== 'browser') {
      translate.mutate({ text: clean, target_language: effectiveTarget,
        ...(cfg.source_language !== 'auto' ? { source_language: cfg.source_language } : {}) },
        { onSuccess: (r) => setTranslated(r.text) });
    }
  };

  const startBrowser = (): boolean => {
    const w = window as unknown as { SpeechRecognition?: new () => Recognition;
      webkitSpeechRecognition?: new () => Recognition };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) { setCaption(t('meet.voice_unsupported')); return false; }
    const rec = new Ctor();
    rec.lang = cfg.source_language === 'auto' ? 'ar' : cfg.source_language;
    rec.continuous = true; rec.interimResults = true;
    rec.onresult = (e) => {
      const last = e.results[e.results.length - 1];
      if (last?.[0]) onText(last[0].transcript);
    };
    rec.onend = () => { if (stopRef.current) rec.start(); };
    stopRef.current = () => { stopRef.current = null; rec.onend = null; rec.stop(); };
    rec.start();
    return true;
  };

  const startServer = async (): Promise<boolean> => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        chunks.length = 0;
        void blob.arrayBuffer().then((buf) => {
          let binary = '';
          const bytes = new Uint8Array(buf);
          for (let i = 0; i < bytes.length; i += 32768) {
            binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
          }
          transcribe.mutate({ audio_base64: btoa(binary), mime: blob.type,
            ...(cfg.source_language !== 'auto' ? { language: cfg.source_language } : {}) },
            { onSuccess: (r) => onText(r.text) });
        });
        if (stopRef.current) recorder.start();
      };
      stopRef.current = () => {
        stopRef.current = null;
        if (recorder.state !== 'inactive') recorder.stop();
        stream.getTracks().forEach((track) => track.stop());
      };
      recorder.start();
      const timer = window.setInterval(() => {
        if (recorder.state === 'recording') recorder.stop();
        else window.clearInterval(timer);
      }, 8000);
      return true;
    } catch {
      setCaption(t('meet.voice_unsupported'));
      return false;
    }
  };

  const toggleListening = () => {
    if (listening) { stopRef.current?.(); setListening(false); return; }
    void (async () => {
      const ok = cfg.provider === 'browser' ? startBrowser() : await startServer();
      setListening(ok);
    })();
  };

  return (
    <div className="space-y-2 rounded border border-border p-3" data-testid="meet-voice">
      <h4 className="text-sm font-semibold">{t('meet.voice_title')}</h4>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {cfg.captions_enabled && (
          <label className="flex items-center gap-1">
            <input type="checkbox" data-testid="meet-voice-captions" checked={captions}
              onChange={(e) => setCaptions(e.target.checked)} />{t('meet.voice_captions')}
          </label>
        )}
        {cfg.translation_enabled && (
          <label className="flex items-center gap-1">
            <input type="checkbox" data-testid="meet-voice-translation" checked={translation}
              onChange={(e) => setTranslation(e.target.checked)} />{t('meet.voice_translation')}
          </label>
        )}
        {cfg.transcription_enabled && (
          <label className="flex items-center gap-1">
            <input type="checkbox" data-testid="meet-voice-transcription" checked={transcription}
              onChange={(e) => setTranscription(e.target.checked)} />{t('meet.voice_transcription')}
          </label>
        )}
        {cfg.translation_enabled && targets.length > 0 && (
          <label className="flex items-center gap-1">{t('meet.voice_target')}
            <select className="input" data-testid="meet-voice-target" value={effectiveTarget}
              onChange={(e) => setTarget(e.target.value)}>
              {targets.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          </label>
        )}
        <button type="button" className="btn text-sm" data-testid="meet-voice-toggle"
          onClick={toggleListening}>
          {listening ? t('meet.voice_stop') : t('meet.voice_start')}
        </button>
        {listening && <span className="text-xs text-mute">{t('meet.voice_listening')}</span>}
      </div>
      {captions && caption && (
        <p className="rounded bg-surface p-2 text-base" data-testid="meet-voice-caption">{caption}</p>
      )}
      {translation && translated && (
        <p className="rounded bg-surface p-2 text-base" data-testid="meet-voice-translated">{translated}</p>
      )}
      {transcription && lines.length > 0 && (
        <div data-testid="meet-voice-transcript">
          <h5 className="text-xs font-semibold">{t('meet.voice_transcript')}</h5>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-sm">{lines.join('\n')}</pre>
        </div>
      )}
    </div>
  );
}
