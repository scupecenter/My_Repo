import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Injectable, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { createPublicKey } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { decryptSecret, encryptSecret } from '../common/totp';
import { integrationEncKeys } from '../integrations/external-integrations.service';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { etagHeader, parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import { requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/pinned-https';
import { isEd25519PublicKeyPem, publicKeyFingerprint, verifySignedLicense } from '../common/signed-license';
import { StepUpService } from '../auth/step-up.service';
import { Auth } from '../auth/decorators';
import {
  LANGUAGE_REFERENCE_FINGERPRINT, LANGUAGE_REFERENCE_KEYS, LANGUAGE_REFERENCE_PLACEHOLDERS, LANGUAGE_REFERENCE_TOTAL,
} from './language-reference';
import type { AuthContext } from '../auth/auth.types';

const reason = z.string().trim().min(3).max(1000);
const httpsUrl = z.string().trim().max(500).refine((v) => /^https:\/\/[^/\s]+/.test(v), 'An https URL.');
const VOICE_PROVIDERS = ['browser', 'openai', 'azure', 'deepgram', 'google', 'custom'] as const;
type VoiceProvider = (typeof VOICE_PROVIDERS)[number];
const VOICE_DEFAULT_BASE: Record<VoiceProvider, string> = {
  browser: '', openai: 'https://api.openai.com/v1',
  azure: 'https://api.cognitive.microsofttranslator.com',
  deepgram: 'https://api.deepgram.com', google: 'https://translation.googleapis.com',
  custom: '',
};
const VOICE_OFFICIAL_HOSTS: Partial<Record<VoiceProvider, string[]>> = {
  openai: ['api.openai.com'], deepgram: ['api.deepgram.com'],
  google: ['googleapis.com'], azure: ['microsofttranslator.com', 'cognitiveservices.azure.com'],
};
const voiceLang = z.string().trim().regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/);
const voiceObject = z.object({
  enabled: z.boolean().default(false),
  captions_enabled: z.boolean().default(true),
  translation_enabled: z.boolean().default(true),
  transcription_enabled: z.boolean().default(true),
  voiceover_enabled: z.boolean().default(false),
  voiceover_rate: z.number().min(0.5).max(2).default(1),
  provider: z.enum(VOICE_PROVIDERS).default('browser'),
  base_url: httpsUrl.optional().or(z.literal('')),
  region: z.string().trim().max(60).optional(),
  model: z.string().trim().max(120).optional(),
  translation_model: z.string().trim().max(120).optional(),
  source_language: z.union([z.literal('auto'), voiceLang]).default('auto'),
  target_languages: z.array(voiceLang).max(20).default([]),
  store_transcript: z.boolean().default(false),
  retention_days: z.number().int().min(1).max(3650).default(30),
  secret: z.string().max(1000).optional(),
  clear_secret: z.boolean().optional(),
  reason,
}).strict();
const voiceSaveSchema = voiceObject;
const voiceTestSchema = voiceObject.omit({ enabled: true, reason: true })
  .extend({ enabled: z.boolean().optional(), reason: reason.optional() });
const voiceTranscribeSchema = z.object({
  audio_base64: z.string().min(1).max(36_000_000),
  mime: z.string().trim().max(100).default('audio/webm'),
  language: voiceLang.optional(),
}).strict();
const voiceTranslateSchema = z.object({
  text: z.string().trim().min(1).max(5000),
  source_language: voiceLang.optional(),
  target_language: voiceLang,
}).strict();
const voiceTranscriptSchema = z.object({
  meeting_id: z.string().uuid(),
  text: z.string().trim().min(1).max(5000),
  language: voiceLang.optional(),
  translated_text: z.string().trim().min(1).max(5000).optional(),
  target_language: voiceLang.optional(),
}).strict();

/** Why these voice switches cannot be enabled together, or null when they can.
 * Translation needs a provider with a translation door (browser and Deepgram
 * have none) and at least one target language, and enabling with every switch
 * off would turn on nothing. Checked before the connection test so a setting
 * that can never work is refused at save time, not discovered in a meeting. */
export function voiceEnableProblem(b: {
  captions_enabled: boolean; translation_enabled: boolean;
  transcription_enabled: boolean; voiceover_enabled: boolean;
  provider: VoiceProvider; target_languages: string[];
}): string | null {
  if (!b.captions_enabled && !b.translation_enabled
    && !b.transcription_enabled && !b.voiceover_enabled) {
    return 'Turn on at least one of captions, translation, transcription or voice-over before enabling meeting voice.';
  }
  if (b.translation_enabled && (b.provider === 'browser' || b.provider === 'deepgram')) {
    return `The ${b.provider} provider has no translation service; choose OpenAI, Azure, Google or a custom endpoint, or turn translation off.`;
  }
  if (b.translation_enabled && b.target_languages.length === 0) {
    return 'Enter at least one translation target language, or turn translation off.';
  }
  return null;
}

/** The provider's own connection-test door. */
export function voiceProbe(provider: VoiceProvider, baseUrl: string, secret: string, region: string):
  { base: string; path: string; headers: Record<string, string> } {
  const base = baseUrl.replace(/\/+$/, '');
  switch (provider) {
    case 'deepgram':
      return { base, path: '/v1/projects', headers: { authorization: `Token ${secret}` } };
    case 'azure':
      return { base, path: '/languages?api-version=3.0',
        headers: { 'Ocp-Apim-Subscription-Key': secret,
          ...(region ? { 'Ocp-Apim-Subscription-Region': region } : {}) } };
    case 'google':
      return { base, path: `/language/translate/v2/languages?key=${encodeURIComponent(secret)}`, headers: {} };
    default:
      return { base, path: '/models', headers: { authorization: `Bearer ${secret}` } };
  }
}

type VoiceCall = { base: string; path: string; headers: Record<string, string>; body: string | Buffer };

/** The provider's transcription call for one audio chunk. */
export function voiceTranscribeCall(provider: VoiceProvider, baseUrl: string, secret: string,
  a: { audio: Buffer; mime: string; language: string; model: string; region: string }): VoiceCall {
  const base = baseUrl.replace(/\/+$/, '');
  if (provider === 'deepgram') {
    const q = new URLSearchParams({ model: a.model || 'nova-2', smart_format: 'true',
      ...(a.language ? { language: a.language } : { detect_language: 'true' }) });
    return { base, path: `/v1/listen?${q}`, body: a.audio,
      headers: { authorization: `Token ${secret}`, 'content-type': a.mime } };
  }
  if (provider === 'google') {
    return { base: 'https://speech.googleapis.com',
      path: `/v1/speech:recognize?key=${encodeURIComponent(secret)}`,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ config: { encoding: 'WEBM_OPUS', sampleRateHertz: 48000,
          languageCode: a.language || 'ar', enableAutomaticPunctuation: true },
        audio: { content: a.audio.toString('base64') } }) };
  }
  if (provider === 'azure') {
    const host = a.region ? `https://${a.region}.stt.speech.microsoft.com` : base;
    const q = new URLSearchParams({ language: a.language || 'ar-EG', format: 'detailed' });
    return { base: host, path: `/speech/recognition/conversation/cognitiveservices/v1?${q}`,
      body: a.audio,
      headers: { 'Ocp-Apim-Subscription-Key': secret, 'content-type': a.mime } };
  }
  // openai / custom: OpenAI-compatible multipart transcription.
  const boundary = `----voice-${Date.now().toString(36)}`;
  const field = (name: string, value: string) =>
    `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
  const ext = a.mime.includes('wav') ? 'wav' : a.mime.includes('mp4') ? 'mp4' : 'webm';
  const body = Buffer.concat([
    Buffer.from(field('model', a.model || 'whisper-1')
      + (a.language ? field('language', a.language) : '')
      + `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="chunk.${ext}"\r\nContent-Type: ${a.mime}\r\n\r\n`),
    a.audio, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  return { base, path: '/audio/transcriptions', body,
    headers: { authorization: `Bearer ${secret}`,
      'content-type': `multipart/form-data; boundary=${boundary}` } };
}

type VoiceTranscriptReply = {
  text?: string; DisplayText?: string;
  NBest?: Array<{ Display?: string }>;
  results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string }> }> }
    | Array<{ alternatives?: Array<{ transcript?: string }> }>;
};
export function voiceTranscribeText(provider: VoiceProvider, text: string): string {
  try {
    const j = JSON.parse(text) as VoiceTranscriptReply;
    if (provider === 'deepgram') {
      const r = j.results as { channels?: Array<{ alternatives?: Array<{ transcript?: string }> }> } | undefined;
      return String(r?.channels?.[0]?.alternatives?.[0]?.transcript ?? '');
    }
    if (provider === 'google') {
      const r = (Array.isArray(j.results) ? j.results : []) as Array<{ alternatives?: Array<{ transcript?: string }> }>;
      return r.map((x) => x.alternatives?.[0]?.transcript ?? '').join(' ').trim();
    }
    if (provider === 'azure') return String(j.DisplayText ?? j.NBest?.[0]?.Display ?? '');
    return String(j.text ?? '');
  } catch { return ''; }
}

/** The provider's translation call for one caption line. */
export function voiceTranslateCall(provider: VoiceProvider, baseUrl: string, secret: string,
  a: { text: string; source: string; target: string; model: string; region: string }): VoiceCall {
  const base = baseUrl.replace(/\/+$/, '');
  if (provider === 'azure') {
    const q = new URLSearchParams({ 'api-version': '3.0', to: a.target,
      ...(a.source ? { from: a.source } : {}) });
    return { base, path: `/translate?${q}`,
      headers: { 'Ocp-Apim-Subscription-Key': secret, 'content-type': 'application/json',
        ...(a.region ? { 'Ocp-Apim-Subscription-Region': a.region } : {}) },
      body: JSON.stringify([{ Text: a.text }]) };
  }
  if (provider === 'google') {
    return { base, path: `/language/translate/v2?key=${encodeURIComponent(secret)}`,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q: a.text, target: a.target, format: 'text',
        ...(a.source ? { source: a.source } : {}) }) };
  }
  if (provider === 'deepgram') {
    // Deepgram has no translation door; route through its configured base as an
    // OpenAI-compatible chat endpoint only when the admin pointed it at one.
    throw new Error('Deepgram transcribes but does not translate; choose OpenAI, Azure, Google or a custom endpoint for meeting translation.');
  }
  return { base, path: '/chat/completions',
    headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: a.model || 'gpt-4o-mini', temperature: 0,
      messages: [
        { role: 'system', content: `Translate the meeting caption into ${a.target}. Answer with the translation only.` },
        { role: 'user', content: a.text }] }) };
}

type VoiceTranslateReply = {
  data?: { translations?: Array<{ translatedText?: string }> };
  choices?: Array<{ message?: { content?: string } }>;
};
export function voiceTranslateText(provider: VoiceProvider, text: string): string {
  try {
    if (provider === 'azure') {
      const j = JSON.parse(text) as Array<{ translations?: Array<{ text?: string }> }>;
      return String(j[0]?.translations?.[0]?.text ?? '');
    }
    const j = JSON.parse(text) as VoiceTranslateReply;
    if (provider === 'google') return String(j.data?.translations?.[0]?.translatedText ?? '');
    return String(j.choices?.[0]?.message?.content ?? '').trim();
  } catch { return ''; }
}

const licenseKeySchema = z.object({
  enabled: z.boolean(),
  public_key_pem: z.string().trim().max(4000).default(''),
  clear_key: z.boolean().optional(),
  confirm_replace: z.boolean().optional(),
  reason,
}).strict();
const packSchema = z.object({
  code: z.string().trim().regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/),
  name: z.string().trim().min(2).max(80),
  dir: z.enum(['ltr', 'rtl']).default('ltr'),
  translations: z.record(z.string().max(200), z.string().max(2000)),
}).strict();
const packSaveSchema = z.object({ pack: packSchema, enabled: z.boolean().default(true), reason }).strict();

type JsonValue = string | number | boolean | null | JsonValue[] | Json;
type Json = { [key: string]: JsonValue };
const jsonObj = (v: JsonValue | undefined): Json =>
  (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const jsonStr = (v: JsonValue | undefined, fallback = ''): string =>
  (typeof v === 'string' ? v : fallback);
const jsonArr = (v: JsonValue | undefined): Json[] =>
  (Array.isArray(v) ? v.filter((x): x is Json => !!x && typeof x === 'object' && !Array.isArray(x)) : []);
const translationsOf = (v: JsonValue | undefined): Record<string, string> =>
  Object.fromEntries(Object.entries(jsonObj(v)).filter((e): e is [string, string] => typeof e[1] === 'string'));
export type LanguageCompleteness = {
  complete: boolean; total: number; valid: number; percent: number;
  missing_count: number; extra_count: number; error_count: number;
  missing: string[]; extra: string[]; errors: string[];
  reference_fingerprint: string;
};
const placeholderNames = (value: string): string[] =>
  [...new Set([...value.matchAll(/\{\{([^{}]*)\}\}/g)].map((m) => m[1]!.trim()))].sort();
/**
 * Completeness of an added language pack against the built-in English reference
 * (activation 34): missing or empty keys and placeholder mismatches block enabling;
 * extra keys are reported and stripped before the pack reaches a screen. An
 * incomplete pack is a draft only - it is never enabled, listed in the switcher or
 * served as a live language.
 */
export function languageCompleteness(translations: Record<string, string>): LanguageCompleteness {
  const missing: string[] = []; const errors: string[] = [];
  for (const key of LANGUAGE_REFERENCE_KEYS) {
    const value = translations[key];
    if (value === undefined || value.trim() === '') { missing.push(key); continue; }
    const want = LANGUAGE_REFERENCE_PLACEHOLDERS[key] ?? '';
    const got = placeholderNames(value);
    const balanced = (value.match(/\{\{/g) ?? []).length === (value.match(/\}\}/g) ?? []).length
      && got.every((n) => /^[A-Za-z0-9_.-]+$/.test(n));
    if (!balanced || got.join(',') !== want) errors.push(key);
  }
  const extra = Object.keys(translations).filter((k) => !LANGUAGE_REFERENCE_KEYS.has(k)).sort();
  const valid = LANGUAGE_REFERENCE_TOTAL - missing.length - errors.length;
  return {
    complete: missing.length === 0 && errors.length === 0,
    total: LANGUAGE_REFERENCE_TOTAL, valid,
    percent: Math.floor((valid / LANGUAGE_REFERENCE_TOTAL) * 10000) / 100,
    missing_count: missing.length, extra_count: extra.length, error_count: errors.length,
    missing: missing.sort(), extra, errors: errors.sort(),
    reference_fingerprint: LANGUAGE_REFERENCE_FINGERPRINT,
  };
}
const completenessSummary = (c: LanguageCompleteness) => ({
  complete: c.complete, total: c.total, valid: c.valid, percent: c.percent,
  missing_count: c.missing_count, extra_count: c.extra_count, error_count: c.error_count,
  missing: c.missing.slice(0, 100), extra: c.extra.slice(0, 100), errors: c.errors.slice(0, 100),
  reference_fingerprint: c.reference_fingerprint,
});

/**
 * Activation settings (migration 12424): signed-license vendor key, meeting voice and added
 * languages. The admin enters the values, tests them against the real server, enables or
 * disables them, and wipes the secret or key - no server-environment edit and no extra code.
 * Secrets are sealed (AES-256-GCM, AAD per setting) with the integration
 * secret key (INTEGRATION_ENC_KEY, domain-separated derivation while unset;
 * never the TOTP key itself) and never returned. Values sealed before this
 * change still open through the legacy key in the same ring, so the stored
 * vendor-key format (public_key_enc, AAD license:vendor_key) is unchanged.
 */
@Injectable()
export class ActivationService {
  constructor(
    private readonly door: DbDoorService,
    private readonly access: AccessService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly stepUp: StepUpService,
  ) {}

  private async setting(key: string): Promise<{ value: Json; version: number }> {
    const j = await this.door.rawDoorJ(Prisma.sql`SELECT activation_setting_json(${key}::text) AS j`);
    return (j as { value: Json; version: number } | null) ?? { value: {}, version: 0 };
  }
  // version is the parsed If-Match: null is `*` (any version), which the database
  // door accepts as no precondition (admin_save_activation_setting, migration 12424).
  private async save(key: string, value: Json, why: string, version: number | null): Promise<{ value: Json; version: number }> {
    return this.door.doorJ<{ value: Json; version: number }>(Prisma.sql`
      SELECT admin_save_activation_setting(${key}::text, ${JSON.stringify(value)}::jsonb, ${why}::text, ${version}::int) AS j`);
  }
  /** One gateway call through the pinned-address door: the URL is resolved and
   * validated once, and the socket can only reach those validated addresses. */
  private async gatewayCall(baseUrl: string, path: string,
    opts: { method?: string; headers: Record<string, string>; body?: string | Buffer; timeoutMs?: number },
  ): Promise<{ status: number; ok: boolean; text: string }> {
    const resolved = await resolveWebhookUrl(`${baseUrl}${path}`);
    if ('error' in resolved) throw new Error(`address refused: ${resolved.error}`);
    const r = await requestPinnedHttpsBody(resolved.target, {
      method: opts.method ?? 'GET', headers: opts.headers, body: opts.body,
      timeoutMs: opts.timeoutMs ?? 15_000, maxResponseBytes: 1_000_000,
    });
    return { status: r.status, ok: r.status >= 200 && r.status < 300, text: r.body.toString('utf8') };
  }
  private sealKeys(): Buffer[] {
    const keys = integrationEncKeys(this.config.totpEncKey, this.config.integrationEncKey);
    if (!keys?.length) throw problems.badRequest('The encryption key is not configured.');
    return keys;
  }
  private seal(aad: string, secret: string): string {
    return encryptSecret(this.sealKeys()[0]!, aad, Buffer.from(secret, 'utf8'));
  }
  private unseal(aad: string, enc: string): string {
    if (!enc) return '';
    let last: unknown;
    for (const key of this.sealKeys()) {
      try { return decryptSecret(key, aad, enc).toString('utf8'); } catch (e) { last = e; }
    }
    throw last instanceof Error ? last : new Error('sealed value does not open');
  }

  // ---- Meeting voice: live captions, translation and transcription (item 21) ----
  // One setting (voice.meeting), sealed key, provider chosen in Settings:
  // browser (on-device speech recognition, no key), openai, azure, deepgram,
  // google, or a custom https OpenAI-compatible endpoint. Enabling needs a
  // passing real connection test with the same values; nothing here reads a
  // server-environment key, so activation is enter -> test -> enable.
  private voiceDto(value: Json, version: number) {
    const list = (v: JsonValue | undefined): string[] =>
      (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    return {
      enabled: value.enabled === true,
      captions_enabled: value.captions_enabled !== false,
      translation_enabled: value.translation_enabled !== false,
      transcription_enabled: value.transcription_enabled !== false,
      voiceover_enabled: value.voiceover_enabled === true,
      voiceover_rate: Math.min(2, Math.max(0.5, Number(value.voiceover_rate ?? 1) || 1)),
      provider: VOICE_PROVIDERS.includes(jsonStr(value.provider) as VoiceProvider)
        ? jsonStr(value.provider) : 'browser',
      base_url: jsonStr(value.base_url),
      region: jsonStr(value.region),
      model: jsonStr(value.model),
      translation_model: jsonStr(value.translation_model),
      source_language: jsonStr(value.source_language, 'auto'),
      target_languages: list(value.target_languages),
      store_transcript: value.store_transcript === true,
      retention_days: Number(value.retention_days ?? 30),
      has_secret: Boolean(jsonStr(value.secret_enc)),
      version,
    };
  }
  async getVoiceMeeting() {
    await this.access.requireAdmin('admin.settings', 'view');
    const s = await this.setting('voice.meeting');
    return this.voiceDto(s.value, s.version);
  }
  /** The values a test/transcribe/translate call uses: the submitted ones, with
   * the sealed stored key only when provider and host are unchanged. */
  private async voiceValues(raw: unknown, forSave = false) {
    const b = parse(forSave ? voiceSaveSchema : voiceTestSchema, raw) as
      z.infer<typeof voiceSaveSchema>;
    const cur = (await this.setting('voice.meeting')).value;
    const provider = b.provider;
    const baseUrl = (b.base_url ?? '').replace(/\/+$/, '') || VOICE_DEFAULT_BASE[provider];
    let secret = b.clear_secret ? '' : (b.secret ?? '');
    if (!secret && !b.clear_secret) {
      const sameDoor = jsonStr(cur.provider, 'browser') === provider
        && (jsonStr(cur.base_url).replace(/\/+$/, '') || VOICE_DEFAULT_BASE[provider]) === baseUrl;
      if (sameDoor && jsonStr(cur.secret_enc)) secret = this.unseal('voice.meeting', jsonStr(cur.secret_enc));
    }
    return { b, cur, provider, baseUrl, secret };
  }
  private voiceProblem(provider: VoiceProvider, baseUrl: string, secret: string): string | null {
    if (provider === 'browser') return null;
    if (!secret) return 'Enter the provider API key before testing or enabling meeting voice.';
    const host = (() => { try { return new URL(baseUrl).hostname; } catch { return ''; } })();
    const official = VOICE_OFFICIAL_HOSTS[provider];
    if (official && !official.some((h) => host === h || host.endsWith(`.${h}`))) {
      return `The ${provider} key is only sent to ${official.join(' or ')}; ${host || baseUrl} was refused. Use the custom provider for another https endpoint.`;
    }
    if (provider === 'custom' && !/^https:\/\//.test(baseUrl)) {
      return 'The custom meeting-voice endpoint must be an https URL.';
    }
    return null;
  }
  /** Real connection test against the provider's own door (never a fake ping):
   * OpenAI/custom list models, Deepgram reads projects, Azure asks the
   * Translator languages door with the key, Google lists translation
   * languages, browser needs no key and answers at once. */
  async testVoiceMeeting(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const { b, provider, baseUrl, secret } = await this.voiceValues(raw);
    const enableProblem = voiceEnableProblem(b);
    if (enableProblem) return { ok: false, detail: enableProblem };
    const problem = this.voiceProblem(provider, baseUrl, secret);
    if (problem) return { ok: false, detail: problem };
    if (provider === 'browser') {
      return { ok: true, detail: 'Browser speech recognition runs on each participant device; no key or server call is needed.' };
    }
    try {
      const probe = voiceProbe(provider, baseUrl, secret, b.region ?? '');
      const r = await this.gatewayCall(probe.base, probe.path, { headers: probe.headers });
      return r.ok
        ? { ok: true, detail: `${provider} answered ${r.status}; the key works.` }
        : { ok: false, detail: `${provider} answered ${r.status}; check the key, region and endpoint.` };
    } catch (e) {
      return { ok: false, detail: `Could not reach ${provider}: ${(e as Error).message.slice(0, 200)}` };
    }
  }
  async putVoiceMeeting(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { b, provider, baseUrl, secret } = await this.voiceValues(raw, true);
    if (b.enabled) {
      const enableProblem = voiceEnableProblem(b);
      if (enableProblem) throw problems.validation(
        [{ path: '/translation_enabled', code: 'invalid', message: enableProblem }],
        'Meeting voice was not enabled: nothing was saved.');
      const problem = this.voiceProblem(provider, baseUrl, secret);
      if (problem) throw problems.validation(
        [{ path: '/secret', code: 'invalid', message: problem }],
        'Meeting voice was not enabled: nothing was saved.');
      const test = await this.testVoiceMeeting({ ...b, secret: secret || undefined });
      if (!test.ok) throw problems.validation(
        [{ path: '/provider', code: 'test_failed', message: test.detail }],
        'Meeting voice was not enabled: the connection test failed, so nothing was saved.');
    }
    const value: Json = {
      enabled: b.enabled,
      captions_enabled: b.captions_enabled,
      translation_enabled: b.translation_enabled,
      transcription_enabled: b.transcription_enabled,
      voiceover_enabled: b.voiceover_enabled,
      voiceover_rate: b.voiceover_rate,
      provider, base_url: baseUrl, region: b.region ?? '',
      model: b.model ?? '', translation_model: b.translation_model ?? '',
      source_language: b.source_language,
      target_languages: b.target_languages,
      store_transcript: b.store_transcript,
      retention_days: b.retention_days,
      secret_enc: secret ? this.seal('voice.meeting', secret) : '',
    };
    const saved = await this.save('voice.meeting', value, b.reason, version);
    return this.voiceDto(saved.value, saved.version);
  }
  /** The live in-meeting configuration every participant reads: switches,
   * provider and languages only — never the key. */
  async voiceMeetingRuntime() {
    const s = await this.setting('voice.meeting');
    const d = this.voiceDto(s.value, s.version);
    return { enabled: d.enabled, captions_enabled: d.captions_enabled,
      translation_enabled: d.translation_enabled,
      transcription_enabled: d.transcription_enabled,
      voiceover_enabled: d.voiceover_enabled, voiceover_rate: d.voiceover_rate,
      store_transcript: d.store_transcript,
      provider: d.provider,
      source_language: d.source_language, target_languages: d.target_languages };
  }
  private async voiceRuntimeValues() {
    const s = await this.setting('voice.meeting');
    const d = this.voiceDto(s.value, s.version);
    if (!d.enabled) throw problems.validation(
      [{ path: '/enabled', code: 'disabled', message: 'Meeting voice is switched off in Settings.' }],
      'Meeting voice is off.');
    const secret = jsonStr(s.value.secret_enc)
      ? this.unseal('voice.meeting', jsonStr(s.value.secret_enc)) : '';
    return { d, secret, baseUrl: d.base_url || VOICE_DEFAULT_BASE[d.provider as VoiceProvider] };
  }
  /** Transcribe one recorded chunk through the configured provider. Browser
   * provider transcribes on the device, so the server refuses clearly. */
  async transcribeVoiceMeeting(raw: unknown) {
    const b = parse(voiceTranscribeSchema, raw);
    const { d, secret, baseUrl } = await this.voiceRuntimeValues();
    if (!d.transcription_enabled && !d.captions_enabled) throw problems.validation(
      [{ path: '/transcription_enabled', code: 'disabled', message: 'Transcription and captions are switched off in Settings.' }],
      'Transcription is off.');
    const provider = d.provider as VoiceProvider;
    if (provider === 'browser') throw problems.validation(
      [{ path: '/provider', code: 'browser', message: 'The browser provider transcribes on the participant device; no server transcription is needed.' }],
      'Browser transcription is on-device.');
    const audio = Buffer.from(b.audio_base64, 'base64');
    if (!audio.length || audio.length > 25 * 1024 * 1024) throw problems.validation(
      [{ path: '/audio_base64', code: 'invalid', message: 'The audio chunk is empty or larger than 25 MB.' }],
      'Invalid audio chunk.');
    const language = b.language || (d.source_language === 'auto' ? '' : d.source_language);
    const call = voiceTranscribeCall(provider, baseUrl, secret, {
      audio, mime: b.mime, language, model: d.model, region: d.region });
    const r = await this.gatewayCall(call.base, call.path,
      { method: 'POST', headers: call.headers, body: call.body, timeoutMs: 120_000 });
    if (!r.ok) throw problems.validation(
      [{ path: '/provider', code: 'provider_error', message: `${provider} transcription answered ${r.status}: ${r.text.slice(0, 300)}` }],
      'Transcription failed at the provider.');
    const text = voiceTranscribeText(provider, r.text);
    return { text, language: language || null, provider };
  }
  /** Translate one caption line through the configured provider. */
  async translateVoiceMeeting(raw: unknown) {
    const b = parse(voiceTranslateSchema, raw);
    const { d, secret, baseUrl } = await this.voiceRuntimeValues();
    if (!d.translation_enabled) throw problems.validation(
      [{ path: '/translation_enabled', code: 'disabled', message: 'Meeting translation is switched off in Settings.' }],
      'Translation is off.');
    if (d.target_languages.length && !d.target_languages.includes(b.target_language)) {
      throw problems.validation(
        [{ path: '/target_language', code: 'invalid', message: `Target language ${b.target_language} is not enabled in Settings.` }],
        'Target language is not enabled.');
    }
    const provider = d.provider as VoiceProvider;
    if (provider === 'browser') throw problems.validation(
      [{ path: '/provider', code: 'browser', message: 'The browser provider has no translation service; choose a provider with translation in Settings.' }],
      'Browser provider cannot translate.');
    const call = voiceTranslateCall(provider, baseUrl, secret, {
      text: b.text, source: b.source_language ?? '', target: b.target_language,
      model: d.translation_model || d.model, region: d.region });
    const r = await this.gatewayCall(call.base, call.path,
      { method: 'POST', headers: call.headers, body: call.body, timeoutMs: 60_000 });
    if (!r.ok) throw problems.validation(
      [{ path: '/provider', code: 'provider_error', message: `${provider} translation answered ${r.status}: ${r.text.slice(0, 300)}` }],
      'Translation failed at the provider.');
    return { text: voiceTranslateText(provider, r.text), source_language: b.source_language ?? null,
      target_language: b.target_language, provider };
  }

  /** Store one transcript line on its meeting (store_transcript in Settings).
   * The database door checks the caller is a meeting participant, purges lines
   * older than retention_days and audits the write without the text. */
  async recordVoiceTranscript(raw: unknown) {
    const b = parse(voiceTranscriptSchema, raw);
    const { d } = await this.voiceRuntimeValues();
    if (!d.store_transcript) throw problems.validation(
      [{ path: '/store_transcript', code: 'disabled', message: 'Storing the transcript is switched off in Settings.' }],
      'Transcript storage is off.');
    return this.door.doorJ<Json>(Prisma.sql`
      SELECT meeting_voice_transcript_record(${b.meeting_id}::uuid, ${b.text}::text,
        ${b.language ?? null}::text, ${b.translated_text ?? null}::text,
        ${b.target_language ?? null}::text, ${d.retention_days}::int) AS j`);
  }
  /** The stored transcript lines of one meeting, oldest first. Readable while
   * meeting voice is off so history survives a switch-off; the door checks the
   * caller is a participant and purges lines past retention_days first. */
  async listVoiceTranscripts(meetingId: string | undefined) {
    const id = parse(z.string().uuid(), meetingId);
    const s = await this.setting('voice.meeting');
    const d = this.voiceDto(s.value, s.version);
    return this.door.doorJ<Json>(Prisma.sql`
      SELECT meeting_voice_transcript_list(${id}::uuid, ${d.retention_days}::int) AS j`);
  }

  // ---- Signed-license vendor key (entered in Settings, not a server file) ----
  /** The vendor public key entered on screen, sealed at rest (legacy plain
   * rows still read, then re-seal on the next save); never returned. */
  private licensePem(value: Json): string {
    const enc = jsonStr(value.public_key_enc);
    if (enc) { try { return this.unseal('license:vendor_key', enc); } catch { return ''; } }
    return jsonStr(value.public_key_pem);
  }
  private licenseDto(value: Json, version: number) {
    let fingerprint: string | null = null;
    const pem = this.licensePem(value);
    if (pem) { try { fingerprint = publicKeyFingerprint(pem); } catch { fingerprint = null; } }
    return { enabled: value.enabled === true, has_key: Boolean(pem), fingerprint, version };
  }
  async getLicenseKey() {
    await this.access.requireAdmin('admin.settings', 'view');
    const s = await this.setting('license.vendor_key');
    return this.licenseDto(s.value, s.version);
  }
  /** Test a vendor public key: it must be a readable Ed25519 key; a sample document is verified when given. */
  async testLicenseKey(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(z.object({ public_key_pem: z.string().trim().max(4000),
      document: z.unknown().optional() }).strict(), raw);
    if (b.public_key_pem.includes('REPLACE_WITH')) {
      return { ok: false, detail: 'That is the release placeholder, not a vendor public key. Paste the real Ed25519 public key PEM.' };
    }
    if (b.public_key_pem.includes('PRIVATE KEY')) {
      return { ok: false, detail: 'That is a private key. The private key never enters this system; paste the vendor public key PEM only.' };
    }
    let key;
    try { key = createPublicKey(b.public_key_pem); }
    catch { return { ok: false, detail: 'That is not a readable public key PEM.' }; }
    if (key.asymmetricKeyType !== 'ed25519') return { ok: false, detail: `The key is ${key.asymmetricKeyType}; a signed license needs an Ed25519 key.` };
    const fingerprint = publicKeyFingerprint(b.public_key_pem);
    // Verification always runs; an absent sample simply cannot verify, and only
    // then does the answer fall back to the key-only result. The presence of a
    // sample never decides whether the signature check happens.
    let verifyDetail: string | null = null;
    try { verifySignedLicense(b.document, b.public_key_pem, ''); }
    catch (e) { verifyDetail = (e as Error).message; }
    if (verifyDetail === null) {
      return { ok: true, fingerprint, detail: 'The key is Ed25519 and the sample license verifies against it.' };
    }
    if (b.document === undefined) {
      return { ok: true, fingerprint, detail: 'The key is a readable Ed25519 public key.' };
    }
    return { ok: false, fingerprint, detail: verifyDetail };
  }
  /** Install, replace or wipe the vendor public key (the trust anchor): admin.settings
   * edit, a fresh step-up, a reason and the audited activation door. A placeholder or a
   * private key is never saved, the fingerprint must match the trusted fingerprint in
   * the signed-update trust settings when one is entered there, and replacing the key
   * under an existing signed license needs an explicit confirm so it never breaks silently. */
  async putLicenseKey(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(licenseKeySchema, raw);
    await this.stepUp.require(auth);
    const cur = (await this.setting('license.vendor_key')).value;
    const pem = b.clear_key ? '' : b.public_key_pem || this.licensePem(cur);
    // A non-empty key is validated even while disabled: garbage is never stored to fail later
    // at enable or import time, and enabling still requires a passing test on the same value.
    if (pem && !isEd25519PublicKeyPem(pem)) {
      const result = await this.testLicenseKey({ public_key_pem: pem });
      throw problems.validation([{ path: '/public_key_pem', code: 'invalid', message: result.detail }],
        'The vendor key was not saved: the test failed, so nothing was saved.');
    } else if (!pem && b.enabled) {
      throw problems.validation([{ path: '/public_key_pem', code: 'invalid', message: 'Paste the vendor public key before enabling it.' }],
        'The vendor key was not enabled: no key was entered, so nothing was saved.');
    }
    if (pem) {
      const fingerprint = publicKeyFingerprint(pem);
      const trust = await this.door.doorJ<{ settings?: { trusted_key_fingerprint?: string } }>(
        Prisma.sql`SELECT sales_update_trust_settings_state() AS j`).catch((err: unknown) => { console.warn('[p1] activation.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
      const trusted = (trust?.settings?.trusted_key_fingerprint ?? '').trim().toLowerCase();
      if (trusted && trusted !== fingerprint) {
        throw problems.validation([{ path: '/public_key_pem', code: 'key_mismatch',
          message: 'The vendor public key fingerprint does not match the trusted key fingerprint in the signed-update trust settings.' }],
          'The vendor key was not saved: its fingerprint does not match the trusted fingerprint.');
      }
    }
    const changing = pem !== this.licensePem(cur) || b.enabled !== (cur.enabled === true);
    if (changing && !b.confirm_replace) {
      const lic = await this.door.doorJ<{ signed?: boolean; signing_key_fingerprint?: string | null; license_id?: string | null }>(
        Prisma.sql`SELECT license_signed_state() AS j`).catch((err: unknown) => { console.warn('[p1] activation.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
      const newFingerprint = pem && b.enabled ? publicKeyFingerprint(pem) : null;
      if (lic?.signed && lic.signing_key_fingerprint && lic.signing_key_fingerprint !== newFingerprint) {
        throw problems.validation([{ path: '/confirm_replace', code: 'confirm_replace',
          message: `A signed license (${lic.license_id ?? 'installed'}) was verified with the current vendor key. ` +
            'Replacing, disabling or wiping the key means that license can no longer be re-verified; ' +
            'confirm the replacement explicitly to continue.' }],
          'The vendor key was not changed: confirm the replacement under the existing signed license first.');
      }
    }
    const saved = await this.save('license.vendor_key',
      { enabled: b.enabled, public_key_enc: pem ? this.seal('license:vendor_key', pem) : '',
        fingerprint: pem ? publicKeyFingerprint(pem) : null }, b.reason, version);
    return this.licenseDto(saved.value, saved.version);
  }
  /** The Settings vendor key while enabled; signed-license verification uses this key only, with no server fallback. */
  async vendorKeyPem(): Promise<string | null> {
    const s = await this.setting('license.vendor_key');
    const pem = this.licensePem(s.value);
    return s.value.enabled === true && pem ? pem : null;
  }

  // ---- Added languages (language packs) ----
  private packs(value: Json): Json[] { return jsonArr(value.items); }
  async listLanguages() {
    const s = await this.setting('i18n.packs');
    return { items: this.packs(s.value).map((p) => {
      const translations = translationsOf(p.translations);
      const c = languageCompleteness(translations);
      const stored = jsonObj(p.completeness);
      return { code: p.code, name: p.name, dir: p.dir,
        enabled: p.enabled === true && c.complete, keys: Object.keys(translations).length,
        completeness: { ...completenessSummary(c),
          stale: Boolean(stored.reference_fingerprint)
            && stored.reference_fingerprint !== LANGUAGE_REFERENCE_FINGERPRINT,
          checked_at: stored.checked_at ?? null } };
    }), version: s.version };
  }
  async languagePack(code: string) {
    const s = await this.setting('i18n.packs');
    const pack = this.packs(s.value).find((p) => p.code === code && p.enabled === true);
    const storedTranslations = translationsOf(pack?.translations);
    if (!pack || !languageCompleteness(storedTranslations).complete) throw problems.notFound();
    // Extra keys never reach a screen: only the English reference key set is served.
    const translations = Object.fromEntries(
      Object.entries(storedTranslations).filter(([k]) => LANGUAGE_REFERENCE_KEYS.has(k)));
    return { code: pack.code, name: pack.name, dir: pack.dir, translations };
  }
  /** Test a language pack without saving it: shape, key count and placeholder sanity. */
  async testLanguage(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const pack = parse(packSchema, (raw as Json)?.pack ?? raw);
    const keys = Object.keys(pack.translations);
    if (/^(en|ar)(-|$)/i.test(pack.code)) {
      return { ok: false, detail: 'Arabic and English are built in; an added pack needs another code.', keys: keys.length };
    }
    if (keys.length === 0 || keys.length > 20000) {
      return { ok: false, detail: 'A language pack needs from 1 to 20000 translations.', keys: keys.length };
    }
    const totalChars = keys.reduce((sum, k) => sum + k.length + pack.translations[k]!.length, 0);
    if (totalChars > 5_000_000) {
      return { ok: false, detail: 'A language pack is limited to 5 MB of translations.', keys: keys.length };
    }
    const dangerous = keys.filter((k) => k === '__proto__' || k === 'constructor' || k === 'prototype');
    const completeness = languageCompleteness(pack.translations);
    if (dangerous.length) {
      return { ok: false, detail: `Translation keys not allowed: ${dangerous.join(', ')}`, keys: keys.length, completeness };
    }
    if (!completeness.complete) {
      return { ok: false, keys: keys.length, completeness,
        detail: `Draft only: ${completeness.percent}% complete against English `
          + `(${completeness.missing_count} missing, ${completeness.error_count} placeholder errors, `
          + `${completeness.extra_count} extra). It can be saved as a draft and enabled only at 100%.` };
    }
    return { ok: true, keys: keys.length, completeness,
      detail: `Complete ${pack.name} pack: all ${completeness.total} English keys translated`
        + (completeness.extra_count ? ` (${completeness.extra_count} extra keys are ignored).` : '.') };
  }
  async saveLanguage(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(packSaveSchema, raw);
    const result = await this.testLanguage({ pack: b.pack });
    const completeness = result.completeness ?? languageCompleteness(b.pack.translations);
    // A structurally invalid pack saves nothing; an incomplete one saves as a draft
    // only, and enabling it is refused until it is 100% complete against English.
    if (!result.completeness) {
      throw problems.validation([{ path: '/pack', code: 'invalid', message: result.detail }]);
    }
    if (b.enabled && !completeness.complete) {
      throw problems.validation([{ path: '/pack', code: 'incomplete',
        message: `${result.detail} Missing: ${completeness.missing.slice(0, 20).join(', ')}` }],
        'The language pack was not enabled: it is incomplete against English, so nothing was saved.');
    }
    const s = await this.setting('i18n.packs');
    const stored = { ...completenessSummary(completeness), checked_at: new Date().toISOString() };
    const items = [...this.packs(s.value).filter((p) => p.code !== b.pack.code),
      { ...b.pack, enabled: b.enabled, completeness: stored }];
    const saved = await this.save('i18n.packs', { items }, b.reason, s.version);
    return { code: b.pack.code, enabled: b.enabled, version: saved.version,
      completeness: completenessSummary(completeness) };
  }
  async setLanguageEnabled(code: string, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(z.object({ enabled: z.boolean(), reason }).strict(), raw);
    const s = await this.setting('i18n.packs');
    const pack = this.packs(s.value).find((p) => p.code === code);
    if (!pack) throw problems.notFound();
    const completeness = languageCompleteness(translationsOf(pack.translations));
    if (b.enabled && !completeness.complete) {
      throw problems.validation([{ path: '/enabled', code: 'incomplete',
        message: `${completeness.percent}% complete against English `
          + `(${completeness.missing_count} missing, ${completeness.error_count} placeholder errors). `
          + `Missing: ${completeness.missing.slice(0, 20).join(', ')}` }],
        'The language pack was not enabled: it is incomplete against English, so nothing was saved.');
    }
    const stored = { ...completenessSummary(completeness), checked_at: new Date().toISOString() };
    const items = this.packs(s.value).map((p) => p.code === code
      ? { ...p, enabled: b.enabled, completeness: stored } : p);
    const saved = await this.save('i18n.packs', { items }, b.reason, s.version);
    return { code, enabled: b.enabled, version: saved.version,
      completeness: completenessSummary(completeness) };
  }
  async wipeLanguage(code: string, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(z.object({ reason }).strict(), raw);
    const s = await this.setting('i18n.packs');
    if (!this.packs(s.value).some((p) => p.code === code)) throw problems.notFound();
    const items = this.packs(s.value).filter((p) => p.code !== code);
    const saved = await this.save('i18n.packs', { items }, b.reason, s.version);
    return { code, wiped: true, version: saved.version };
  }
}

@Controller('settings')
export class ActivationController {
  constructor(private readonly svc: ActivationService) {}

  @Get('voice-meeting')
  async getVoiceMeeting(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getVoiceMeeting(); res.setHeader('ETag', etagHeader(r.version)); return r;
  }
  @Put('voice-meeting')
  async putVoiceMeeting(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putVoiceMeeting(ifMatch, body); res.setHeader('ETag', etagHeader(r.version)); return r;
  }
  @Post('voice-meeting/test') @HttpCode(200)
  testVoiceMeeting(@Body() body: unknown) { return this.svc.testVoiceMeeting(body); }
  @Get('voice-meeting/runtime')
  voiceMeetingRuntime() { return this.svc.voiceMeetingRuntime(); }
  @Post('voice-meeting/transcribe') @HttpCode(200)
  transcribeVoiceMeeting(@Body() body: unknown) { return this.svc.transcribeVoiceMeeting(body); }
  @Post('voice-meeting/translate') @HttpCode(200)
  translateVoiceMeeting(@Body() body: unknown) { return this.svc.translateVoiceMeeting(body); }
  @Post('voice-meeting/transcript') @HttpCode(200)
  async recordVoiceTranscript(@Body() body: unknown) { return this.svc.recordVoiceTranscript(body); }
  @Get('voice-meeting/transcript')
  async listVoiceTranscripts(@Query('meeting_id') meetingId: string | undefined) {
    return this.svc.listVoiceTranscripts(meetingId);
  }

  @Get('license-key')
  async getLicenseKey(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getLicenseKey(); res.setHeader('ETag', etagHeader(r.version)); return r;
  }
  @Put('license-key')
  async putLicenseKey(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putLicenseKey(auth, ifMatch, body); res.setHeader('ETag', etagHeader(r.version)); return r;
  }
  @Post('license-key/test') @HttpCode(200)
  testLicenseKey(@Body() body: unknown) { return this.svc.testLicenseKey(body); }

  @Get('languages')
  listLanguages() { return this.svc.listLanguages(); }
  @Get('languages/:code')
  languagePack(@Param('code') code: string) { return this.svc.languagePack(code); }
  @Post('languages/test') @HttpCode(200)
  testLanguage(@Body() body: unknown) { return this.svc.testLanguage(body); }
  @Post('languages') @HttpCode(200)
  saveLanguage(@Body() body: unknown) { return this.svc.saveLanguage(body); }
  @Put('languages/:code/enabled')
  setLanguageEnabled(@Param('code') code: string, @Body() body: unknown) { return this.svc.setLanguageEnabled(code, body); }
  @Delete('languages/:code')
  wipeLanguage(@Param('code') code: string, @Body() body: unknown) { return this.svc.wipeLanguage(code, body); }
}
