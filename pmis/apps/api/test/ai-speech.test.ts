import { describe, expect, it } from 'vitest';
import { speechEndpoint, transcriptionForm, ttsBody, parseTranscription, translatePrompt, providerAttemptEndpoints, transcriptSegments, geminiTranscribeBody, geminiSpeechBody, parseGeminiAudio } from '../src/ai/ai-speech';

describe('AI speech + live translation (package 43)', () => {
  it('endpoints derive from the configured provider base, never a fixed host', () => {
    expect(speechEndpoint('http://localhost:11434/v1', 'transcriptions')).toBe('http://localhost:11434/v1/audio/transcriptions');
    expect(speechEndpoint('https://api.openai.com/v1/', 'speech')).toBe('https://api.openai.com/v1/audio/speech');
    expect(speechEndpoint('https://x.test/v1/chat/completions', 'translations')).toBe('https://x.test/v1/audio/translations');
  });
  it('multipart form carries model/language/file and no secret field', () => {
    const f = transcriptionForm({ model: 'whisper-1', language: 'ar', fileName: 'a.webm', contentType: 'audio/webm', bytes: Buffer.from('abc') });
    expect(f.contentType).toContain('multipart/form-data; boundary=');
    const text = f.body.toString('utf8');
    expect(text).toContain('name="model"'); expect(text).toContain('whisper-1');
    expect(text).toContain('name="language"'); expect(text).toContain('filename="a.webm"');
    expect(text.toLowerCase()).not.toContain('api_key');
  });
  it('tts body and transcription parse are strict', () => {
    expect(ttsBody({ model: 'tts-1', voice: 'alloy', text: 'hi' })).toEqual({ model: 'tts-1', voice: 'alloy', input: 'hi', response_format: 'mp3' });
    expect(parseTranscription('{"text":" hello ","language":"ar"}')).toEqual({ text: 'hello', language: 'ar' });
    expect(parseTranscription('{}')).toBeNull();
  });
  it('multipart fields cannot inject headers through CRLF in model/language/type', () => {
    const f = transcriptionForm({ model: 'm\r\nX-Evil: 1', language: 'ar\r\n', fileName: 'a"b.webm', contentType: 'audio/webm\r\nX-Evil: 1', bytes: Buffer.from('abc') });
    const text = f.body.toString('utf8');
    expect(text).not.toContain('\r\nX-Evil');
    expect(text).toContain('Content-Type: audio/webm\r\n');
  });
  it('live translation prompt names the target language only', () => {
    const p = translatePrompt('مرحبا', 'en');
    expect(p).toContain('en'); expect(p).toContain('مرحبا');
  });
  it('local fallbacks apply to speech/embeddings attempts, external only with fallback on', () => {
    const providers = {
      local: { endpoint_url: 'http://localhost:11434/v1', local_fallbacks: [{ endpoint_url: 'http://localhost:1234/v1', default_model: 'm2' }] },
      external: { endpoint_url: 'https://api.example.test/v1' },
    };
    expect(providerAttemptEndpoints('local', false, providers)).toEqual([
      { kind: 'local', endpoint_url: 'http://localhost:11434/v1' },
      { kind: 'local', endpoint_url: 'http://localhost:1234/v1' },
    ]);
    expect(providerAttemptEndpoints('external', false, providers)).toEqual([
      { kind: 'external', endpoint_url: 'https://api.example.test/v1' },
    ]);
    expect(providerAttemptEndpoints('external', true, providers).map((a) => a.kind)).toEqual(['external', 'local', 'local']);
  });
  it('meeting transcript segments respect the artifact door limits', () => {
    const segs = transcriptSegments('x'.repeat(12000));
    expect(segs).toHaveLength(3);
    expect(segs.every((s) => s.text.length <= 5000 && s.speaker && s.start_s >= 0)).toBe(true);
    expect(transcriptSegments('  hello  ')).toEqual([{ speaker: 'AI transcription', start_s: 0, text: 'hello' }]);
  });
});

describe('native speech shapes (package 38)', () => {
  it('Gemini/Vertex transcribe carries inline audio and a transcript-only ask', () => {
    const b = geminiTranscribeBody({ bytes: Buffer.from('abc'), contentType: 'audio/wav', language: 'ar' }) as any;
    expect(b.contents[0].parts[0].text).toContain('language: ar');
    expect(b.contents[0].parts[1].inline_data).toEqual({ mime_type: 'audio/wav', data: Buffer.from('abc').toString('base64') });
    const t = geminiTranscribeBody({ bytes: Buffer.from('abc'), contentType: 'bad type', translate: true }) as any;
    expect(t.contents[0].parts[0].text).toContain('translate it to English');
    expect(t.contents[0].parts[1].inline_data.mime_type).toBe('audio/webm');
  });
  it('Gemini/Vertex TTS asks for AUDIO modality and parses inline audio strictly', () => {
    const b = geminiSpeechBody({ text: 'مرحبا', voice: 'Kore' }) as any;
    expect(b.generationConfig.responseModalities).toEqual(['AUDIO']);
    expect(b.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Kore');
    const ok = parseGeminiAudio(JSON.stringify({ candidates: [{ content: { parts: [
      { inlineData: { data: Buffer.from('pcm').toString('base64'), mimeType: 'audio/L16' } }] } }] }));
    expect(ok?.audio.toString()).toBe('pcm'); expect(ok?.contentType).toBe('audio/L16');
    expect(parseGeminiAudio('{"candidates":[]}')).toBeNull();
    expect(parseGeminiAudio('not json')).toBeNull();
  });
});

describe('activation fingerprint, DLQ and complete delete (packages 13/38/43)', () => {
  it('the saved-provider fingerprint binds the sealed key ciphertext, never the value', async () => {
    const { aiProviderFingerprint, encHash } = await import('../src/ai/ai.service');
    const p = { endpoint_url: 'https://api.example.test/v1', models: ['m1'], default_model: 'm1', timeout_ms: 30000 };
    const a = aiProviderFingerprint('external', p, true, false, encHash('ciphertext-one'), '');
    const same = aiProviderFingerprint('external', p, true, false, encHash('ciphertext-one'), '');
    const replacedKey = aiProviderFingerprint('external', p, true, false, encHash('ciphertext-two'), '');
    const changedEndpoint = aiProviderFingerprint('external', { ...p, endpoint_url: 'https://other.example.test/v1' }, true, false, encHash('ciphertext-one'), '');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(same).toBe(a);
    expect(replacedKey).not.toBe(a);
    expect(changedEndpoint).not.toBe(a);
    expect(encHash('')).toBe('');
  });
});

describe('speech inbound engine: field map, conflict, pagination (point 6)', () => {
  it('maps custom segment fields, reports duplicate conflicts, rejects empty', async () => {
    const { mapTranscriptSegments, segmentPages, validSegmentFieldMap } =
      await import('../src/ai/ai-speech');
    const r = mapTranscriptSegments([
      { who: 'Sara', at: 0, words: ' hello ' },
      { who: 'Sara', at: 0, words: 'different' },
      { who: 'Omar', at: 5, words: 'world' },
      { who: 'Omar', at: 9, words: '  ' },
    ], { speaker: 'who', start_s: 'at', text: 'words' });
    expect(r.segments).toEqual([
      { speaker: 'Sara', start_s: 0, text: 'hello' },
      { speaker: 'Omar', start_s: 5, text: 'world' },
    ]);
    expect(r.conflicts).toHaveLength(1);
    expect(r.rejected).toBe(1);
    expect(validSegmentFieldMap({ text: '__proto__.x' })).toBe(false);
    const pages = segmentPages(Array.from({ length: 4500 }, (_, i) => i), 2000);
    expect(pages.map((pg) => pg.length)).toEqual([2000, 2000, 500]);
  });
  it('every key door runs the fingerprint gate and surfaces exist', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const svc = readFileSync(join(__dirname, '..', 'src', 'ai', 'ai.service.ts'), 'utf8');
    expect(svc.match(/keyChangeGate\(b\.provider, b\.reason\)/g)).toHaveLength(4);
    for (const s of ['connectorCatalog', 'reportCenter', 'mobileSummary']) {
      expect(svc, s).toContain(s);
    }
    const migration = readFileSync(join(__dirname, '..', 'prisma', 'migrations',
      '12743_ai_delete_config', 'migration.sql'), 'utf8');
    const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql',
      '12743_ai_delete_config.sql'), 'utf8');
    expect(mirror).toBe(migration);
    expect(migration).toContain('ai_key_change_gate');
    expect(migration).toContain('integrations.connector.ai_assistant');
    // 12743 replays before settings_registry (9639); the 999803 late
    // binding re-declares the tab-4 connectors so a fresh install has them.
    const late = readFileSync(join(__dirname, '..', 'prisma', 'migrations',
      '999803_ai_provider_adapters_late_binding', 'migration.sql'), 'utf8');
    const lateMirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql',
      '999803_ai_provider_adapters_late_binding.sql'), 'utf8');
    expect(lateMirror).toBe(late);
    for (const k of ['integrations.connector.ai_assistant',
      'integrations.connector.ai_providers', 'integrations.connector.voice_translation'])
      expect(late, k).toContain(k);
    expect(late).toContain('ON CONFLICT (key) DO NOTHING');
    expect(migration).toContain('"tab": 4');
    const controller = readFileSync(join(__dirname, '..', 'src', 'settings',
      'ai-settings.controller.ts'), 'utf8');
    for (const s of ['settings/ai/catalog', 'settings/ai/report-center',
      'settings/ai/mobile-summary']) expect(controller, s).toContain(s);
  });
});
