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

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('CON-15 execution proof as sham_app', () => {
  it('voice run record/dashboard, direct empty, anon refused as sham_app', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const rec = await asApp(async () => (await execDb.query(
        `SELECT public.voice_transcribe_run_record($1::jsonb, 'con15 exec test') AS j`,
        [JSON.stringify({ provider: 'exec-voice', model: 'exec-model', action: 'test', state: 'ok', detail: 'exec run' })])).rows[0].j);
      expect(rec.state).toBe('ok');
      const dash = await asApp(async () => (await execDb.query(
        `SELECT public.voice_provider_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('exec-voice');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.voice_transcribe_runs WHERE provider = 'exec-voice'`)).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.voice_transcribe_run_record($1::jsonb, 'con15 anon')`,
        [JSON.stringify({ provider: 'anon', action: 'test', state: 'ok' })]), /actor|privilege|reason/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
