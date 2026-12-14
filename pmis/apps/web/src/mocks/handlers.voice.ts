// MSW handlers for voice notes (contract 0.15.2520). Synthetic only. The rules mirror migration 2520: the switch, the length and size limits, the author-only withdraw.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { VoiceConfig, VoiceNote } from '@/api/voice';
import { guard, problem } from './handlers';

const B = API_BASE;
const DEFAULT: VoiceConfig = { version: 0, enabled: false, max_seconds: 120, max_mb: 10, retention_days: null, transcript: true, dictation_enabled: false, commands_enabled: false, tts_enabled: false, language: 'auto', dialect: 'ar-LY', tts_rate: 1, provider: 'browser', raw_retention_days: 0, emergency_stop: false };
let cfg: VoiceConfig = { ...DEFAULT };
let notes: (VoiceNote & { gone?: boolean })[] = [];
let n = 0;
export const resetVoiceMock = (): void => { cfg = { ...DEFAULT }; notes = []; n = 0; };

export const voiceHandlers = [
  http.get(`${B}/voice-notes/config`, () => { const g = guard(); if (g) return g; return HttpResponse.json(cfg, { headers: { ETag: `"${cfg.version}"` } }); }),
  http.put(`${B}/voice-notes/config`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Partial<VoiceConfig> & { reason: string };
    const rest: Partial<VoiceConfig> = { ...b }; delete (rest as { reason?: string }).reason;
    cfg = { ...cfg, ...rest, version: cfg.version + 1 };
    return HttpResponse.json(cfg);
  }),
  http.get(`${B}/voice-notes`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url);
    const items = notes.filter((x) => !x.gone && x.target_type === u.searchParams.get('target_type') && x.target_id === u.searchParams.get('target_id'));
    return HttpResponse.json({ enabled: cfg.enabled, transcript: cfg.transcript, max_seconds: cfg.max_seconds, can_add: true, items, dictation_enabled: cfg.dictation_enabled && !cfg.emergency_stop, commands_enabled: cfg.commands_enabled && !cfg.emergency_stop, tts_enabled: cfg.tts_enabled && !cfg.emergency_stop, language: cfg.language, dialect: cfg.dialect, tts_rate: cfg.tts_rate, provider: cfg.provider, raw_retention_days: cfg.raw_retention_days, emergency_stop: cfg.emergency_stop });
  }),
  http.post(`${B}/voice-notes`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const fd = await request.formData();
    if (!cfg.enabled) return problem(403, 'action_forbidden', 'Voice notes are off.');
    const ms = Number(fd.get('duration_ms'));
    if (!(ms >= 500) || ms > cfg.max_seconds * 1000) return problem(422, 'validation_failed', 'Too long.', { errors: [{ path: '/duration_ms', code: 'too_long', message: 'Too long.' }] });
    const note: VoiceNote = { id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, target_type: fd.get('target_type') as VoiceNote['target_type'], target_id: String(fd.get('target_id')), mime_type: 'audio/webm',
      size_bytes: (fd.get('file') as File).size, duration_ms: ms, transcript: null, author_name: 'Mock User', created_at: new Date().toISOString(), mine: true };
    notes.push(note);
    return HttpResponse.json(note, { status: 201 });
  }),
  http.put(`${B}/voice-notes/:id/transcript`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const x = notes.find((m) => m.id === params.id && !m.gone);
    if (!x) return problem(404, 'not_found', 'Not found.');
    x.transcript = ((await request.json()) as { text: string | null }).text;
    return HttpResponse.json(x);
  }),
  http.post(`${B}/voice-notes/:id/withdraw`, ({ params }) => {
    const g = guard(); if (g) return g;
    const x = notes.find((m) => m.id === params.id && !m.gone);
    if (!x) return problem(404, 'not_found', 'Not found.');
    x.gone = true;
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(`${B}/admin/voice-notes/purge`, () => {
    const g = guard(); if (g) return g;
    if (cfg.retention_days === null) return problem(422, 'validation_failed', 'Retention is off.', { errors: [{ path: '/', code: 'invalid', message: 'Retention is off.' }] });
    return HttpResponse.json({ purged: 0, removed: 0 });
  }),
];
