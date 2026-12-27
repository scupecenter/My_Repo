import { describe, expect, it } from 'vitest';
import { speechEndpoint, transcriptionForm, ttsBody, parseTranscription, translatePrompt } from '../src/ai/ai-speech';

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
});
