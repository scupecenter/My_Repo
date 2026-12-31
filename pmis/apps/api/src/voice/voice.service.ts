import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { DoorService } from '../platform/db-door';
import { StorageService, newObjectKey } from '../documents/storage.service';
import { sniffAudio } from './voice-sniff';
import { APPROVED_VOICES, clampSpeechRate, generatedSpeechLabel, voiceUseGate } from './approved-voices';
import { providerConfigOf, providerGate, sampleWav, transcribeWithProvider, validateProviderConfig, VOICE_TRANSCRIBE_JOB, type ProviderTransport } from './voice-provider';
import { resolveWebhookUrl, requestPinnedHttpsBody } from '../integrations/pinned-https';
import { DurableJobsService } from '../jobs/durable-jobs.service';

type Json = Record<string, unknown>;

const target = z.object({ target_type: z.enum(['site', 'task', 'snag']), target_id: z.string().uuid() }).strict();
const upload = target.extend({ duration_ms: z.coerce.number().int().min(500).max(600000) }).strict();
const configSchema = z
  .object({
    enabled: z.boolean().optional(),
    transcript: z.boolean().optional(),
    max_seconds: z.number().int().min(10).max(600).optional(),
    max_mb: z.number().int().min(1).max(25).optional(),
    retention_days: z.number().int().min(30).max(3650).nullable().optional(),
    dictation_enabled: z.boolean().optional(),
    commands_enabled: z.boolean().optional(),
    tts_enabled: z.boolean().optional(),
    language: z.enum(['auto', 'ar', 'en']).optional(),
    dialect: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).optional(),
    tts_rate: z.number().min(0.5).max(2).optional(),
    provider: z.enum(['browser', 'local', 'external']).optional(),
    provider_url: z.string().max(500).optional(),
    provider_model: z.string().max(120).optional(),
    provider_key_ref: z.string().max(120).optional(),
    provider_language: z.string().max(12).optional(),
    data_residency: z.enum(['in_country_only', 'external_allowed']).optional(),
    raw_retention_days: z.number().int().min(0).max(3650).optional(),
    emergency_stop: z.boolean().optional(),
    reason: z.string().min(3).max(500),
  })
  .strict();
const transcriptSchema = z.object({ text: z.string().max(4000).nullable() }).strict();
const reasonSchema = z.object({ reason: z.string().min(3).max(500) }).strict();

/** Voice notes (migration 2520, contract 0.15.2520). The database decides every rule (setting, region, right, size, length); this carries the call and the audio. */
@Injectable()
export class VoiceService extends DoorService {
  constructor(db: DbService, private readonly storage: StorageService, private readonly jobs: DurableJobsService) {
    super(db, { preconditionDetail: 'The settings changed since you read them. Reload and try again.' });
    // CON-15: the durable transcription job; a saved note enqueues it when a server provider is on.
    this.jobs.register(VOICE_TRANSCRIBE_JOB, async (job) => {
      const noteId = String((job.payload as { note_id?: unknown }).note_id ?? '');
      return this.transcribe(noteId, 'voice_transcribe job');
    });
  }

  /** AI-14.06: the config carries the approved system-voice catalogue only (no cloning), the
   * generated-speech label and the speech rate clamped to the approved range. */
  async config(): Promise<Json> {
    const cfg = await this.run<Json>(Prisma.sql`SELECT voice_config_get() AS r`);
    const rate = typeof cfg.tts_rate === 'number' ? cfg.tts_rate : 1;
    return { ...cfg, approved_voices: APPROVED_VOICES.filter((v) => voiceUseGate({ kind: 'catalogue', voiceId: v.voiceId }).allowed), voice_cloning_allowed: false,
      generated_speech_label: generatedSpeechLabel({ labelGeneratedSpeech: cfg.tts_enabled === true }),
      tts_rate_clamped: clampSpeechRate(rate) };
  }

  saveConfig(version: number | null, raw: unknown): Promise<Json> {
    const { reason, ...cfg } = parse(configSchema, raw);
    // AI-14.06: the stored speech rate never leaves the approved 0.75x-1.5x range.
    if (typeof cfg.tts_rate === 'number') cfg.tts_rate = clampSpeechRate(cfg.tts_rate);
    const providerErrors = validateProviderConfig(providerConfigOf(cfg as Record<string, unknown>));
    if (providerErrors.length) throw new ProblemException(422, 'validation_failed', { detail: providerErrors.join('; ') });
    return this.run<Json>(Prisma.sql`SELECT voice_config_set(${JSON.stringify(cfg)}::jsonb, ${version}::integer, ${reason}::text) AS r`);
  }

  list(q: unknown): Promise<Json> {
    const t = parse(target, q);
    return this.run<Json>(Prisma.sql`SELECT voice_list(${t.target_type}::text, ${t.target_id}::uuid) AS r`);
  }

  /** The audio is checked, scanned and stored first; the row follows. A row that the database refuses removes the object again. */
  async add(file: { buffer: Buffer } | undefined, fields: unknown): Promise<Json> {
    const b = parse(upload, fields);
    if (!file) throw new ProblemException(422, 'validation_failed', { detail: 'Send the recording as the multipart field "file".', errors: [{ path: '/file', code: 'required', message: 'Send the recording as the multipart field "file".' }] });
    // the read and write checks, the switch and the limits come before anything is stored
    const state = await this.run<{ enabled: boolean; can_add: boolean }>(Prisma.sql`SELECT voice_list(${b.target_type}::text, ${b.target_id}::uuid) AS r`);
    if (!state.enabled) throw new ProblemException(403, 'action_forbidden', { detail: 'Voice notes are off.' });
    if (!state.can_add) throw new ProblemException(403, 'action_forbidden', { detail: 'You need the edit right in the region of this record.' });
    const cfg = await this.config();
    if (file.buffer.length > Number(cfg.max_mb) * 1048576) throw new ProblemException(413, 'file_too_large', { detail: `A voice note may be ${String(cfg.max_mb)} MB at most.`, extra: { max_mb: cfg.max_mb } });
    if (b.duration_ms > Number(cfg.max_seconds) * 1000) throw new ProblemException(422, 'validation_failed', { detail: `A voice note may be ${String(cfg.max_seconds)} seconds at most.`, errors: [{ path: '/duration_ms', code: 'too_long', message: `At most ${String(cfg.max_seconds)} seconds.` }] });
    const sn = sniffAudio(file.buffer);
    if (!sn.ok) throw new ProblemException(422, 'file_rejected', { detail: sn.detail, extra: { reason: 'format_not_allowed' }, errors: [{ path: '/file', code: 'format_not_allowed', message: sn.detail }] });
    const key = newObjectKey('docs');
    await this.storage.store.put(key, file.buffer); // clamd scans first; an infected file is refused with 422 and never stored
    try {
      const meta = { storage_key: key, mime_type: sn.mime, ext: sn.ext, size_bytes: file.buffer.length, sha256: createHash('sha256').update(file.buffer).digest('hex'), duration_ms: b.duration_ms };
      const saved = await this.run<Json>(Prisma.sql`SELECT voice_add(${b.target_type}::text, ${b.target_id}::uuid, ${JSON.stringify(meta)}::jsonb) AS r`);
      const provider = providerConfigOf(cfg);
      if (provider.provider !== 'browser' && typeof saved.id === 'string') {
        await this.jobs.enqueue({ kind: VOICE_TRANSCRIBE_JOB, payload: { note_id: saved.id }, idempotencyKey: `voice-transcribe:${saved.id}` });
      }
      return saved;
    } catch (e) {
      await this.storage.store.remove(key).catch(() => undefined);
      throw e;
    }
  }

  async audio(id: string): Promise<{ buffer: Buffer; mime: string }> {
    const r = await this.run<{ storage_key: string; mime_type: string }>(Prisma.sql`SELECT voice_get(${id}::uuid) AS r`);
    // a voice note is small (the limit is in the setting), so it is read whole
    const chunks: Buffer[] = [];
    for await (const c of await this.storage.store.get(r.storage_key)) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
    return { buffer: Buffer.concat(chunks), mime: r.mime_type };
  }

  /** CON-15: the pinned-HTTPS transport; the sealed key is resolved by reference at call time and never stored. */
  private transport(): ProviderTransport {
    return async (req) => {
      const resolved = await resolveWebhookUrl(req.url);
      if ('error' in resolved) throw new ProblemException(422, 'validation_failed', { detail: `provider_url: ${resolved.error}` });
      const res = await requestPinnedHttpsBody(resolved.target, { method: 'POST', headers: req.headers, body: req.body, timeoutMs: 60000, maxResponseBytes: 1048576 });
      return { status: res.status, body: res.body.toString('utf8') };
    };
  }

  private async providerSwitches(): Promise<{ enabled: boolean; external_send_enabled: boolean }> {
    const cfg = await this.run<Json>(Prisma.sql`SELECT voice_provider_cfg() AS r`);
    return { enabled: cfg.enabled === true, external_send_enabled: cfg.external_send_enabled === true };
  }

  /** CON-15 Settings test: a short silent sample to the configured provider; the run row is the evidence. */
  async testProvider(raw: unknown): Promise<Json> {
    const { reason } = parse(reasonSchema, raw);
    const cfg = await this.config();
    const provider = providerConfigOf(cfg);
    const gate = providerGate(provider, await this.providerSwitches());
    if (!gate.ok) throw new ProblemException(422, 'validation_failed', { detail: gate.reason });
    try {
      const text = await transcribeWithProvider(provider, sampleWav(), 'audio/wav', 'sample.wav', this.transport(), null);
      await this.run<Json>(Prisma.sql`SELECT voice_transcribe_run_record(${JSON.stringify({ provider: provider.provider, model: provider.provider_model, action: 'test', state: 'ok', detail: text.slice(0, 120) })}::jsonb, ${reason}::text) AS r`);
      return { ok: true, provider: provider.provider, model: provider.provider_model };
    } catch (e) {
      const detail = e instanceof Error ? e.message : 'provider test failed';
      await this.run<Json>(Prisma.sql`SELECT voice_transcribe_run_record(${JSON.stringify({ provider: provider.provider, model: provider.provider_model, action: 'test', state: 'failed', detail })}::jsonb, ${reason}::text) AS r`);
      throw new ProblemException(422, 'validation_failed', { detail });
    }
  }

  /** CON-15: transcribe one saved note through the configured provider and store the transcript. */
  async transcribe(id: string, reason: string): Promise<Json> {
    const cfg = await this.config();
    const provider = providerConfigOf(cfg);
    const gate = providerGate(provider, await this.providerSwitches());
    if (!gate.ok) throw new ProblemException(422, 'validation_failed', { detail: gate.reason });
    const audio = await this.audio(id);
    try {
      const text = await transcribeWithProvider(provider, audio.buffer, audio.mime, 'voice-note', this.transport(), null);
      const saved = await this.setTranscript(id, { text: text.slice(0, 4000) });
      await this.run<Json>(Prisma.sql`SELECT voice_transcribe_run_record(${JSON.stringify({ note_id: id, provider: provider.provider, model: provider.provider_model, action: 'transcribe', state: 'ok', detail: '' })}::jsonb, ${reason}::text) AS r`);
      return saved;
    } catch (e) {
      const detail = e instanceof Error ? e.message : 'transcription failed';
      await this.run<Json>(Prisma.sql`SELECT voice_transcribe_run_record(${JSON.stringify({ note_id: id, provider: provider.provider, model: provider.provider_model, action: 'transcribe', state: 'failed', detail })}::jsonb, ${reason}::text) AS r`);
      throw e;
    }
  }

  providerDashboard(): Promise<Json> {
    return this.run<Json>(Prisma.sql`SELECT voice_provider_dashboard_json() AS r`);
  }

  setTranscript(id: string, raw: unknown): Promise<Json> {
    const b = parse(transcriptSchema, raw);
    return this.run<Json>(Prisma.sql`SELECT voice_transcript_set(${id}::uuid, ${b.text}::text) AS r`);
  }

  async withdraw(id: string, raw: unknown): Promise<void> {
    const b = parse(reasonSchema, raw);
    await this.run<unknown>(Prisma.sql`SELECT true AS r FROM (SELECT voice_withdraw(${id}::uuid, ${b.reason}::text)) x`);
  }

  /** The retention run: the database purges the rows and returns the keys; the objects are removed after. Refused while retention_days is null. */
  async purge(raw: unknown): Promise<Json> {
    const b = parse(reasonSchema, raw);
    const r = await this.run<{ count: number; keys: string[] }>(Prisma.sql`SELECT voice_purge(${b.reason}::text) AS r`);
    let removed = 0;
    for (const k of r.keys) {
      try {
        await this.storage.store.remove(k);
        removed++;
      } catch {
        /* an object that is already gone is not an error */
      }
    }
    return { purged: r.count, removed };
  }
}
