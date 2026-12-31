import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  providerGate, sampleWav, transcribeWithProvider, validateProviderConfig,
  type VoiceProviderConfig,
} from '../src/voice/voice-provider';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312501_con15_voice_provider.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312501_con15_voice_provider/migration.sql'), 'utf8');

const local: VoiceProviderConfig = {
  provider: 'local', provider_url: 'https://speech.internal.example/v1/audio/transcriptions',
  provider_model: 'whisper-large', provider_key_ref: '', provider_language: 'ar-LY',
  data_residency: 'in_country_only',
};
const external: VoiceProviderConfig = {
  ...local, provider: 'external', provider_url: 'https://api.example/v1/audio/transcriptions',
  provider_key_ref: 'voice/external-key', data_residency: 'external_allowed',
};

describe('CON-15 voice provider', () => {
  it('accept: a voice note gets a transcript through the injected transport, without a browser', async () => {
    const seen: { url: string; body: string }[] = [];
    const text = await transcribeWithProvider(local, sampleWav(), 'audio/wav', 'note.wav',
      async (req) => { seen.push({ url: req.url, body: req.body.toString('latin1') }); return { status: 200, body: '{"text":"  تم إنجاز الموقع  "}' }; },
      null);
    expect(text).toBe('تم إنجاز الموقع');
    expect(seen[0]!.url).toBe(local.provider_url);
    expect(seen[0]!.body).toContain('whisper-large');
    expect(seen[0]!.body).toContain('ar-LY');
  });

  it('gate: switches ship OFF, external needs residency and a sealed-key reference', () => {
    expect(providerGate(local, { enabled: false, external_send_enabled: false }).ok).toBe(false);
    expect(providerGate(local, { enabled: true, external_send_enabled: false }).ok).toBe(true);
    expect(providerGate(external, { enabled: true, external_send_enabled: false }).ok).toBe(false);
    expect(providerGate(external, { enabled: true, external_send_enabled: true }).ok).toBe(true);
    expect(validateProviderConfig({ ...external, data_residency: 'in_country_only' }).join(' ')).toContain('data_residency');
    expect(validateProviderConfig({ ...external, provider_key_ref: '' }).join(' ')).toContain('provider_key_ref');
    expect(validateProviderConfig({ ...local, provider_url: 'ftp://x' }).join(' ')).toContain('provider_url');
  });

  it('migration+mirror identical; settings OFF; RLS definer; durable job named', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'voice_transcribe_runs', 'voice.provider', '"enabled":false',
      'external_send_enabled', 'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
      'provider_key_ref', 'data_residency',
    ]) expect(sql).toContain(needle);
  });
});
