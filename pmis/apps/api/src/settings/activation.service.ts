import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Injectable, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHmac, createPublicKey, timingSafeEqual } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { etagHeader, parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import { requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/pinned-https';
import { isEd25519PublicKeyPem, publicKeyFingerprint, verifySignedLicense } from '../common/signed-license';
import { StepUpService } from '../auth/step-up.service';
import { Auth, Public } from '../auth/decorators';
import {
  LANGUAGE_REFERENCE_FINGERPRINT, LANGUAGE_REFERENCE_KEYS, LANGUAGE_REFERENCE_PLACEHOLDERS, LANGUAGE_REFERENCE_TOTAL,
} from './language-reference';
import type { AuthContext } from '../auth/auth.types';
import { disputeRequest, disputeStateOf, normaliseDisputePage } from './payment-disputes';
import {
  marketplacePaypalUnit, marketplaceProblem, marketplaceSplit, marketplaceStripeFields,
  paymentConfigFingerprint, paymentDeliveryStatus, type MarketplaceConfig,
} from './payment-package';
export { disputeRequest, disputeStateOf, normaliseDisputePage } from './payment-disputes';

const reason = z.string().trim().min(3).max(1000);
const httpsUrl = z.string().trim().max(500).refine((v) => /^https:\/\/[^/\s]+/.test(v), 'An https URL.');
const PAYMENT_PROVIDERS = ['stripe', 'paypal', 'generic'] as const;
const PAYMENT_ENVIRONMENTS = ['test', 'production'] as const;
type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];
type PaymentEnvironment = (typeof PAYMENT_ENVIRONMENTS)[number];
const providerEnum = z.enum(PAYMENT_PROVIDERS);
const environmentEnum = z.enum(PAYMENT_ENVIRONMENTS);
const pathField = (fallback: string) =>
  z.string().trim().regex(/^\/[A-Za-z0-9/_-]{0,200}$/).default(fallback);
/**
 * Secure payment settings (SEC27-20261221-01, on top of activation 33/50): every
 * gateway (Stripe, PayPal, generic https) is configured, enabled and disabled on its
 * own, and its test and production environments are separate slots with separate
 * sealed secrets, webhook secrets, limits and 3D Secure policy - a test key can
 * never settle a production invoice and switching one gateway never touches another.
 * Card data is never accepted or stored: checkout is always the provider's hosted
 * page, and any card-shaped field in a request is refused before parsing.
 */
const paymentObject = z.object({
  enabled: z.boolean(),
  provider: providerEnum.default('stripe'),
  environment: environmentEnum.default('production'),
  base_url: httpsUrl.optional(),
  client_id: z.string().trim().max(300).default(''),
  secret: z.string().max(1000).optional(),
  clear_secret: z.boolean().optional(),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).default('USD'),
  test_path: pathField('/health'),
  checkout_path: pathField('/checkout'),
  webhook_secret: z.string().max(1000).optional(),
  clear_webhook_secret: z.boolean().optional(),
  status_path: pathField('/status'),
  refund_path: pathField('/refund'),
  cancel_path: pathField('/cancel'),
  settlement_timeout_minutes: z.number().int().min(1).max(10080).default(1440),
  // Limits are in minor units of the invoice currency; 0 means no bound on that side.
  min_amount_minor: z.number().int().min(0).max(1_000_000_000_000).default(0),
  max_amount_minor: z.number().int().min(0).max(1_000_000_000_000).default(0),
  // Empty lists allow every currency / country; a non-empty list is an allowlist.
  allowed_currencies: z.array(z.string().trim().regex(/^[A-Za-z]{3}$/)).max(60).default([]),
  allowed_countries: z.array(z.string().trim().regex(/^[A-Za-z]{2}$/)).max(250).default([]),
  three_d_secure: z.enum(['off', 'when_supported', 'required']).default('when_supported'),
  // Marketplace split, OFF by default (Stripe Connect / PayPal payee).
  marketplace_enabled: z.boolean().default(false),
  marketplace_seller_id: z.string().trim().max(200).default(''),
  marketplace_fee_bps: z.number().int().min(0).max(10000).default(0),
  reason,
}).strict();
const paymentRefine = (b: z.infer<typeof paymentObject>, ctx: z.RefinementCtx) => {
  if (b.max_amount_minor > 0 && b.min_amount_minor > b.max_amount_minor) {
    ctx.addIssue({ code: 'custom', path: ['max_amount_minor'],
      message: 'The maximum amount is below the minimum amount.' });
  }
  if (b.allowed_currencies.length
      && !b.allowed_currencies.some((c) => c.toUpperCase() === b.currency.toUpperCase())) {
    ctx.addIssue({ code: 'custom', path: ['currency'],
      message: 'The default currency is not in the allowed currencies.' });
  }
};
const paymentSchema = paymentObject.superRefine(paymentRefine);
const paymentTestSchema = paymentObject.omit({ enabled: true, reason: true })
  .superRefine((b, ctx) => paymentRefine({ ...b, enabled: false, reason: 'test' }, ctx));
const checkoutSchema = z.object({
  invoice_id: z.string().uuid(),
  idempotency_key: z.string().trim().regex(/^[A-Za-z0-9_-]{8,128}$/),
  success_url: httpsUrl, cancel_url: httpsUrl, reason,
  provider: providerEnum.optional(), environment: environmentEnum.optional(),
}).strict();
const settlementStatusSchema = z.object({ invoice_id: z.string().uuid(), reason }).strict();
const refundSchema = z.object({
  invoice_id: z.string().uuid(),
  // Absent means the whole remaining refundable amount; a partial refund is explicit.
  amount_minor: z.number().int().positive().max(1_000_000_000_000).optional(),
  confirm: z.literal(true), reason,
}).strict();
const cancelCheckoutSchema = z.object({
  invoice_id: z.string().uuid(), confirm: z.literal(true), reason,
}).strict();
const disputeListSchema = z.object({
  provider: providerEnum, environment: environmentEnum.optional(),
  limit: z.number().int().min(1).max(100).default(50),
  cursor: z.string().trim().max(500).optional(), reason,
}).strict();
const disputeActionSchema = z.object({
  invoice_id: z.string().uuid(),
  dispute_id: z.string().trim().min(1).max(200),
  action: z.enum(['accept', 'evidence']),
  evidence_text: z.string().trim().max(10000).default(''),
  confirm: z.literal(true), reason,
}).strict();
const rotateSecretSchema = z.object({
  secret: z.string().trim().min(1).max(2000), reason,
  provider: providerEnum.optional(), environment: environmentEnum.optional(),
}).strict();
const revokeSecretSchema = z.object({
  confirm: z.literal(true), reason,
  provider: providerEnum.optional(), environment: environmentEnum.optional(),
}).strict();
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
  const boundary = `----sham-voice-${Date.now().toString(36)}`;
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
const DEFAULT_BASE: Record<string, string> = { stripe: 'https://api.stripe.com', paypal: 'https://api-m.paypal.com' };
/**
 * The sealed secret is only ever sent to the provider's own host (PayPal sandbox included).
 * A settings editor must not be able to point Stripe/PayPal at another https host and collect
 * the stored secret there; only the generic provider takes an admin-chosen https base URL,
 * and that stays SSRF-checked and address-pinned (resolveWebhookUrl +
 * requestPinnedHttpsBody) on every call, so DNS cannot rebind between check and connect.
 */
const OFFICIAL_HOSTS: Record<string, string[]> = {
  stripe: ['api.stripe.com'],
  paypal: ['api-m.paypal.com', 'api-m.sandbox.paypal.com'],
};
/**
 * A stored secret belongs to the provider and host it was entered for. Switching the
 * provider (Stripe to generic, Stripe to PayPal) or the host (live to sandbox, one
 * generic gateway to another) without entering a fresh secret must never reuse the
 * sealed one, or the old provider's secret would be sent to the new host on the next
 * test, enable or checkout.
 */
export function storedSecretReusable(
  curProvider: string, curBaseUrl: string, nextProvider: string, nextBaseUrl: string,
): boolean {
  if (curProvider !== nextProvider) return false;
  try {
    const cur = new URL(curBaseUrl || DEFAULT_BASE[curProvider] || '');
    const next = new URL(nextBaseUrl || DEFAULT_BASE[nextProvider] || '');
    return cur.protocol === 'https:' && next.protocol === 'https:' && cur.host === next.host;
  } catch { return false; }
}
export function paymentHostProblem(provider: string, baseUrl: string): string | null {
  const hosts = OFFICIAL_HOSTS[provider];
  if (!hosts) return null;
  const host = (() => { try { return new URL(baseUrl).hostname; } catch { return null; } })();
  if (host === null) return 'The payment gateway base URL is not a valid URL.';
  return hosts.includes(host) ? null
    : `The ${provider} secret is only sent to ${hosts.join(' or ')}; ${host} was refused. Use the generic provider for another https gateway.`;
}
/** PayPal amounts are decimal strings; the minor-unit exponent depends on the currency. */
export function paypalAmount(amountMinor: number, currency: string): string {
  const zeroDecimal = ['HUF', 'JPY', 'TWD'];
  const threeDecimal = ['BHD', 'JOD', 'KWD', 'OMR', 'TND'];
  const code = currency.toUpperCase();
  if (zeroDecimal.includes(code)) return String(amountMinor);
  if (threeDecimal.includes(code)) return (amountMinor / 1000).toFixed(3);
  return (amountMinor / 100).toFixed(2);
}

/** One gateway in one environment is one slot; slots never share secrets or limits. */
export const paymentSlotKey = (provider: string, environment: string): string =>
  `${provider}:${environment}`;
function defaultPaymentBaseUrl(provider: string, environment: string): string {
  if (provider === 'paypal') {
    return environment === 'test'
      ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com';
  }
  return DEFAULT_BASE[provider] ?? '';
}
/**
 * Test and production are separate worlds: PayPal test is the sandbox host only and
 * production the live host only, and a recognisable Stripe key prefix must match the
 * environment it is entered in, so a live key is never used as a test key or the reverse.
 */
export function paymentEnvironmentProblem(
  provider: string, environment: string, baseUrl: string, secret = '',
): string | null {
  const host = (() => { try { return new URL(baseUrl).hostname; } catch { return null; } })();
  if (provider === 'paypal') {
    const want = environment === 'test' ? 'api-m.sandbox.paypal.com' : 'api-m.paypal.com';
    if (host !== want) {
      return `PayPal ${environment} is ${want} only; ${host ?? baseUrl} was refused. `
        + 'Test and production credentials are kept apart.';
    }
  }
  if (provider === 'stripe' && secret) {
    const testKey = /^(sk|rk)_test_/.test(secret);
    const liveKey = /^(sk|rk)_live_/.test(secret);
    if (environment === 'test' && liveKey) {
      return 'That is a Stripe live key; the test environment takes a test key (sk_test_…) only.';
    }
    if (environment === 'production' && testKey) {
      return 'That is a Stripe test key; production takes a live key (sk_live_…) only.';
    }
  }
  return null;
}
export type PaymentLimits = {
  min_amount_minor?: number; max_amount_minor?: number;
  allowed_currencies?: string[]; allowed_countries?: string[];
};
/**
 * Server-side checkout limits: amount bounds in minor units, a currency allowlist and
 * a country allowlist. The country comes from the invoice record itself, never from
 * the caller; when countries are restricted and the invoice names none, it is refused.
 */
export function paymentLimitsProblem(
  limits: PaymentLimits, amountMinorValue: number, currency: string, country: string,
): string | null {
  const min = Number(limits.min_amount_minor ?? 0);
  const max = Number(limits.max_amount_minor ?? 0);
  if (min > 0 && amountMinorValue < min) {
    return `The amount is below this gateway's minimum of ${min} minor units.`;
  }
  if (max > 0 && amountMinorValue > max) {
    return `The amount is above this gateway's maximum of ${max} minor units.`;
  }
  const currencies = (limits.allowed_currencies ?? []).map((c) => c.toUpperCase());
  if (currencies.length && !currencies.includes(currency.toUpperCase())) {
    return `${currency.toUpperCase()} is not an allowed currency on this gateway `
      + `(${currencies.join(', ')}).`;
  }
  const countries = (limits.allowed_countries ?? []).map((c) => c.toUpperCase());
  if (countries.length) {
    if (!country) {
      return 'This gateway only pays invoices with a billing country, and this invoice names none.';
    }
    if (!countries.includes(country.toUpperCase())) {
      return `${country.toUpperCase()} is not an allowed country on this gateway `
        + `(${countries.join(', ')}).`;
    }
  }
  return null;
}
/** Stripe Checkout 3D Secure request value for the admin's policy; null omits it. */
export function stripeThreeDSecure(policy: string): string | null {
  if (policy === 'required') return 'any';
  if (policy === 'when_supported') return 'automatic';
  return null;
}
const CARD_FIELD = /(^|_)(card|pan|cvv|cvc|cardnumber|card_number|expiry|exp_month|exp_year|track2)($|_)/i;
/**
 * No card data ever enters or is stored by this system: payment happens on the
 * provider's hosted page. A card-shaped field anywhere in a payment request is
 * refused outright instead of being ignored, so it cannot be logged or persisted.
 */
export function cardDataField(raw: unknown, path = ''): string | null {
  if (!raw || typeof raw !== 'object') return null;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (CARD_FIELD.test(k)) return path ? `${path}.${k}` : k;
    const nested = cardDataField(v, path ? `${path}.${k}` : k);
    if (nested) return nested;
  }
  return null;
}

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

/** Minor-unit exponent by currency (zero- and three-decimal currencies differ). */
function currencyExponent(currency: string): number {
  const code = currency.toUpperCase();
  if (['HUF', 'JPY', 'TWD'].includes(code)) return 0;
  if (['BHD', 'JOD', 'KWD', 'OMR', 'TND'].includes(code)) return 3;
  return 2;
}
export function amountMinor(amount: number, currency: string): number {
  return Math.round(amount * 10 ** currencyExponent(currency));
}
function hmacHex(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}
function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8'); const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}
/**
 * Verify a payment webhook signature with the sealed webhook secret. Stripe signs
 * `<timestamp>.<raw body>` (Stripe-Signature t=,v1=); a generic gateway signs the raw
 * body and sends `x-payment-signature: sha256=<hex>`. A stale timestamp is refused.
 * PayPal sends neither header, so a PayPal webhook is never trusted as signed here:
 * paymentWebhook settles it only from an authenticated query to PayPal itself.
 */
export function verifyPaymentWebhook(
  provider: string, secret: string, rawBody: string,
  headers: Record<string, string | string[] | undefined>, nowMs = Date.now(),
): boolean {
  if (!secret) return false;
  const h = (n: string) => { const v = headers[n]; return Array.isArray(v) ? v[0] : v; };
  if (provider === 'stripe') {
    const sig = h('stripe-signature') ?? '';
    const t = /(?:^|,)t=([0-9]{9,12})/.exec(sig)?.[1];
    const v1 = /(?:^|,)v1=([0-9a-f]{64})/i.exec(sig)?.[1];
    if (!t || !v1 || Math.abs(nowMs / 1000 - Number(t)) > 300) return false;
    return safeEqual(v1.toLowerCase(), hmacHex(secret, `${t}.${rawBody}`));
  }
  const sig = h('x-payment-signature') ?? '';
  const ts = h('x-payment-timestamp');
  if (ts !== undefined && (!/^[0-9]{9,12}$/.test(ts) || Math.abs(nowMs / 1000 - Number(ts)) > 300)) return false;
  return sig.startsWith('sha256=') && safeEqual(sig.slice(7).toLowerCase(), hmacHex(secret, rawBody));
}
/** Map a provider checkout/order/webhook payload to one settlement state. */
export function settlementStateOf(provider: string, data: Json): string {
  // A refunded Stripe charge still carries status 'succeeded', so its event type
  // decides before the generic status fields below.
  if (String(data.type ?? '').toLowerCase() === 'charge.refunded') {
    return data.refunded === true ? 'refunded' : 'pending';
  }
  const raw = String(data.payment_status ?? data.status ?? data.state ?? data.type ?? '').toLowerCase();
  if (['paid', 'complete', 'completed', 'succeeded', 'success', 'captured', 'checkout.session.completed',
    'checkout.session.async_payment_succeeded', 'payment_intent.succeeded',
    'checkout.order.approved', 'payment.capture.completed'].includes(raw)) return 'paid';
  if (['refunded', 'refund', 'payment.capture.refunded'].includes(raw)) return 'refunded';
  if (['cancelled', 'canceled', 'expired', 'checkout.session.expired',
    'payment_intent.canceled'].includes(raw)) return 'cancelled';
  if (['failed', 'failure', 'denied', 'declined', 'payment_intent.payment_failed',
    'checkout.session.async_payment_failed'].includes(raw)) return 'failed';
  return 'pending';
}

/**
 * Activation settings (migration 12424): payment gateway, signed-license vendor key and added
 * languages. The admin enters the values, tests them against the real server, enables or
 * disables them, and wipes the secret or key - no server-environment edit and no extra code.
 * Secrets are sealed (AES-256-GCM, AAD per setting) and never returned.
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
  private seal(aad: string, secret: string): string {
    const key = parseEncKey(this.config.totpEncKey);
    if (!key) throw problems.badRequest('The encryption key is not configured.');
    return encryptSecret(key, aad, Buffer.from(secret, 'utf8'));
  }
  private unseal(aad: string, enc: string): string {
    if (!enc) return '';
    const key = parseEncKey(this.config.totpEncKey);
    if (!key) throw problems.badRequest('The encryption key is not configured.');
    return decryptSecret(key, aad, enc).toString('utf8');
  }

  // ---- Payment gateways (SEC27-20261221-01 over activation 33/50) ----
  // Stored shape: { gateways: { "stripe:test": cfg, "paypal:production": cfg, ... },
  // default_gateway, ...mirror of the default slot }. The mirror keeps every older
  // reader working; the slots are the truth. A value saved before slots existed is
  // read as its one legacy slot, so nothing already configured is lost or repeated.
  private normalizeGateway(cfg: Json, provider: string, environment: string): Json {
    const list = (v: JsonValue | undefined): string[] =>
      (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    return {
      enabled: cfg.enabled === true, provider, environment,
      base_url: jsonStr(cfg.base_url) || defaultPaymentBaseUrl(provider, environment),
      client_id: jsonStr(cfg.client_id), secret_enc: jsonStr(cfg.secret_enc),
      currency: jsonStr(cfg.currency, 'USD').toUpperCase(),
      test_path: jsonStr(cfg.test_path, '/health'),
      checkout_path: jsonStr(cfg.checkout_path, '/checkout'),
      webhook_secret_enc: jsonStr(cfg.webhook_secret_enc),
      status_path: jsonStr(cfg.status_path, '/status'),
      refund_path: jsonStr(cfg.refund_path, '/refund'),
      cancel_path: jsonStr(cfg.cancel_path, '/cancel'),
      settlement_timeout_minutes: Number(cfg.settlement_timeout_minutes ?? 1440),
      min_amount_minor: Number(cfg.min_amount_minor ?? 0),
      max_amount_minor: Number(cfg.max_amount_minor ?? 0),
      allowed_currencies: list(cfg.allowed_currencies).map((c) => c.toUpperCase()),
      allowed_countries: list(cfg.allowed_countries).map((c) => c.toUpperCase()),
      three_d_secure: ['off', 'when_supported', 'required'].includes(jsonStr(cfg.three_d_secure))
        ? jsonStr(cfg.three_d_secure) : 'when_supported',
      secret_generation: Number(cfg.secret_generation ?? (cfg.secret_enc ? 1 : 0)),
      secret_rotated_at: cfg.secret_rotated_at ?? null,
      secret_revoked_at: cfg.secret_revoked_at ?? null,
      marketplace_enabled: cfg.marketplace_enabled === true,
      marketplace_seller_id: jsonStr(cfg.marketplace_seller_id),
      marketplace_fee_bps: Number(cfg.marketplace_fee_bps ?? 0),
      tested_fingerprint: jsonStr(cfg.tested_fingerprint),
      tested_at: cfg.tested_at ?? null,
    };
  }
  private gatewaySlots(value: Json): Record<string, Json> {
    const stored = jsonObj(value.gateways);
    const slots: Record<string, Json> = {};
    for (const [key, cfg] of Object.entries(stored)) {
      const [provider, environment] = key.split(':');
      if (provider && environment && cfg && typeof cfg === 'object' && !Array.isArray(cfg)) {
        slots[paymentSlotKey(provider, environment)] =
          this.normalizeGateway(cfg as Json, provider, environment);
      }
    }
    if (Object.keys(slots).length) return slots;
    if (value.provider || value.secret_enc || value.enabled !== undefined) {
      const provider = jsonStr(value.provider, 'stripe');
      const environment = jsonStr(value.environment)
        || (jsonStr(value.base_url).includes('sandbox') ? 'test' : 'production');
      slots[paymentSlotKey(provider, environment)] =
        this.normalizeGateway(value, provider, environment);
    }
    return slots;
  }
  private gatewayDto(cfg: Json) {
    return {
      enabled: cfg.enabled === true, provider: cfg.provider, environment: cfg.environment,
      base_url: cfg.base_url, client_id: cfg.client_id, has_secret: Boolean(cfg.secret_enc),
      currency: cfg.currency, test_path: cfg.test_path, checkout_path: cfg.checkout_path,
      has_webhook_secret: Boolean(cfg.webhook_secret_enc),
      status_path: cfg.status_path, refund_path: cfg.refund_path, cancel_path: cfg.cancel_path,
      settlement_timeout_minutes: Number(cfg.settlement_timeout_minutes ?? 1440),
      min_amount_minor: Number(cfg.min_amount_minor ?? 0),
      max_amount_minor: Number(cfg.max_amount_minor ?? 0),
      allowed_currencies: cfg.allowed_currencies ?? [],
      allowed_countries: cfg.allowed_countries ?? [],
      three_d_secure: cfg.three_d_secure ?? 'when_supported',
      secret_generation: Number(cfg.secret_generation ?? (cfg.secret_enc ? 1 : 0)),
      secret_rotated_at: cfg.secret_rotated_at ?? null,
      secret_revoked_at: cfg.secret_revoked_at ?? null,
      marketplace_enabled: cfg.marketplace_enabled === true,
      marketplace_seller_id: jsonStr(cfg.marketplace_seller_id),
      marketplace_fee_bps: Number(cfg.marketplace_fee_bps ?? 0),
      tested_fingerprint: jsonStr(cfg.tested_fingerprint) || null,
      tested_at: cfg.tested_at ?? null,
    };
  }
  private paymentDto(value: Json, version: number,
    selector?: { provider?: string; environment?: string }) {
    const slots = this.gatewaySlots(value);
    const keys = Object.keys(slots).sort();
    const wanted = selector?.provider
      ? paymentSlotKey(selector.provider, selector.environment ?? 'production') : '';
    const selectedKey = slots[wanted] ? wanted
      : slots[jsonStr(value.default_gateway)] ? jsonStr(value.default_gateway)
        : keys.find((k) => slots[k]!.enabled === true) ?? keys[0]
          ?? paymentSlotKey('stripe', 'production');
    const selected = slots[selectedKey]
      ?? this.normalizeGateway({}, 'stripe', 'production');
    return {
      ...this.gatewayDto(selected),
      // Every configured gateway/environment, each with its own enabled state.
      gateways: keys.map((k) => this.gatewayDto(slots[k]!)),
      default_gateway: slots[jsonStr(value.default_gateway)]
        ? jsonStr(value.default_gateway) : selectedKey,
      // Hosted checkout only; this system never accepts or stores card data.
      card_storage: 'never', version,
    };
  }
  async getPayment(selector?: { provider?: string; environment?: string }) {
    await this.access.requireAdmin('admin.settings', 'view');
    const s = await this.setting('payment.gateway');
    return this.paymentDto(s.value, s.version, selector);
  }
  /** Sealed per slot (AAD names provider and environment); a secret sealed before
   * slots existed still opens through the legacy AAD, then re-seals per slot on save. */
  private sealSlot(kind: 'gateway' | 'webhook', provider: string, environment: string, secret: string): string {
    return this.seal(`payment:${kind}:${provider}:${environment}`, secret);
  }
  private unsealSlot(kind: 'gateway' | 'webhook', provider: string, environment: string, enc: string): string {
    if (!enc) return '';
    try { return this.unseal(`payment:${kind}:${provider}:${environment}`, enc); }
    catch { return this.unseal(`payment:${kind}`, enc); }
  }
  private assertNoCardData(raw: unknown) {
    const field = cardDataField(raw);
    if (field) {
      throw problems.badRequest(
        `Card data is never accepted or stored here (field ${field}); payment happens on the provider's hosted page.`);
    }
  }
  /** Failure / settlement-mismatch alert: central notifications to the System Admins
   * plus an audit row, through payment_alert_record. Best effort: an alert failure
   * never masks the payment result that raised it. */
  private async paymentAlert(invoiceId: string | null, kind: string, title: string, body: string) {
    try {
      await this.door.doorJ<Json>(Prisma.sql`
        SELECT payment_alert_record(${invoiceId}::uuid, ${kind}::text,
          ${title}::text, ${body}::text) AS j`);
    } catch { /* the payment outcome itself is already recorded and returned */ }
  }
  private async paymentCandidate(b: z.infer<typeof paymentTestSchema>) {
    const cur = (await this.setting('payment.gateway')).value;
    const slot = this.gatewaySlots(cur)[paymentSlotKey(b.provider, b.environment)];
    const baseUrl = (b.base_url ?? defaultPaymentBaseUrl(b.provider, b.environment)).replace(/\/$/, '');
    // The stored secret is reused only inside its own slot on its own host: another
    // gateway, the other environment, or another host never receives it.
    const reusable = Boolean(slot) && storedSecretReusable(
      jsonStr(slot!.provider), jsonStr(slot!.base_url), b.provider, baseUrl);
    const secret = b.secret ?? (b.clear_secret || !reusable
      ? '' : this.unsealSlot('gateway', b.provider, b.environment, jsonStr(slot!.secret_enc)));
    return { ...b, base_url: baseUrl, secret };
  }
  /** A stored slot as a connection candidate; the secret defaults to the stored one. */
  private candidateFromSlot(cfg: Json, provider: PaymentProvider, environment: PaymentEnvironment, secret?: string) {
    return this.paymentCandidate({
      provider, environment,
      base_url: typeof cfg.base_url === 'string' ? cfg.base_url : undefined,
      client_id: jsonStr(cfg.client_id), secret,
      currency: jsonStr(cfg.currency, 'USD'),
      test_path: jsonStr(cfg.test_path, '/health'), checkout_path: jsonStr(cfg.checkout_path, '/checkout'),
      status_path: jsonStr(cfg.status_path, '/status'),
      refund_path: jsonStr(cfg.refund_path, '/refund'), cancel_path: jsonStr(cfg.cancel_path, '/cancel'),
      settlement_timeout_minutes: Number(cfg.settlement_timeout_minutes ?? 1440),
      min_amount_minor: Number(cfg.min_amount_minor ?? 0),
      max_amount_minor: Number(cfg.max_amount_minor ?? 0),
      allowed_currencies: (cfg.allowed_currencies as string[] | undefined) ?? [],
      allowed_countries: (cfg.allowed_countries as string[] | undefined) ?? [],
      three_d_secure: (jsonStr(cfg.three_d_secure, 'when_supported')) as 'off' | 'when_supported' | 'required',
      marketplace_enabled: cfg.marketplace_enabled === true,
      marketplace_seller_id: jsonStr(cfg.marketplace_seller_id),
      marketplace_fee_bps: Number(cfg.marketplace_fee_bps ?? 0),
    });
  }
  private async probePayment(c: Awaited<ReturnType<ActivationService['paymentCandidate']>>): Promise<{ ok: boolean; detail: string }> {
    if (!c.base_url || !c.secret) return { ok: false, detail: 'Base URL and secret are both needed to test.' };
    const hostProblem = paymentHostProblem(c.provider, c.base_url);
    if (hostProblem) return { ok: false, detail: hostProblem };
    const envProblem = paymentEnvironmentProblem(c.provider, c.environment, c.base_url, c.secret);
    if (envProblem) return { ok: false, detail: envProblem };
    try {
      let res: { status: number; ok: boolean; text: string };
      if (c.provider === 'stripe') {
        res = await this.gatewayCall(c.base_url, '/v1/account', { headers: { Authorization: `Bearer ${c.secret}` } });
      } else if (c.provider === 'paypal') {
        if (!c.client_id) return { ok: false, detail: 'PayPal needs the client id as well as the secret.' };
        res = await this.gatewayCall(c.base_url, '/v1/oauth2/token', {
          method: 'POST',
          headers: { Authorization: `Basic ${Buffer.from(`${c.client_id}:${c.secret}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'grant_type=client_credentials',
        });
      } else {
        res = await this.gatewayCall(c.base_url, c.test_path, { headers: { Authorization: `Bearer ${c.secret}` } });
      }
      return res.ok
        ? { ok: true, detail: `Connected: ${c.provider} (${c.environment}) answered ${res.status} with the entered credentials.` }
        : { ok: false, detail: `${c.provider} (${c.environment}) refused the credentials (${res.status}).` };
    } catch (e) { return { ok: false, detail: `Connection failed: ${(e as Error).message}` }; }
  }
  /** Fingerprint of the exact tested config (secret hashed, never stored);
   * enabling stores it and every later use re-checks it, so any edit after
   * the passing test invalidates the enable until re-tested. */
  private candidateFingerprint(c: Awaited<ReturnType<ActivationService['paymentCandidate']>>): string {
    const { clear_secret: _c, clear_webhook_secret: _w, webhook_secret: _ws,
      enabled: _e, reason: _r, ...rest } = c as typeof c & { enabled?: boolean; reason?: string };
    return paymentConfigFingerprint({ ...rest,
      currency: String(rest.currency ?? 'USD').toUpperCase(),
      marketplace_seller_id: String(rest.marketplace_seller_id ?? '').trim(),
      allowed_currencies: [...new Set((rest.allowed_currencies ?? []).map((x) => x.toUpperCase()))].sort(),
      allowed_countries: [...new Set((rest.allowed_countries ?? []).map((x) => x.toUpperCase()))].sort() });
  }
  private marketplaceOf(c: { marketplace_enabled?: boolean; marketplace_seller_id?: string;
    marketplace_fee_bps?: number }): MarketplaceConfig {
    return { enabled: c.marketplace_enabled === true,
      seller_id: c.marketplace_seller_id ?? '', fee_bps: c.marketplace_fee_bps ?? 0 };
  }
  async testPayment(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    this.assertNoCardData(raw);
    const candidate = await this.paymentCandidate(parse(paymentTestSchema, raw));
    const problem = marketplaceProblem(this.marketplaceOf(candidate), candidate.provider);
    if (problem) return { ok: false, detail: problem, fingerprint: null };
    const result = await this.probePayment(candidate);
    return { ...result, fingerprint: result.ok ? this.candidateFingerprint(candidate) : null };
  }
  /** Full delete from Settings: step-up + confirm + reason, then the one
   * payment_settings_delete door removes the setting row and its outbox rows. */
  async deletePaymentSettings(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(z.object({ confirm: z.literal(true), reason }).strict(), raw);
    await this.stepUp.require(auth);
    const r = await this.door.doorJ<Json>(Prisma.sql`
      SELECT payment_settings_delete(${b.reason}::text) AS j`);
    return { deleted: r.deleted === true, rows_deleted: Number(r.rows_deleted ?? 0),
      label_en: 'Payments, licence & Marketplace (deleted)',
      label_ar: 'المدفوعات والترخيص والسوق (حُذفت)' };
  }
  /** One delivery record on the one automation_event_outbox (best effort). */
  private async paymentOutbox(event: string, dedupe: string, httpStatus: number, attempt = 1) {
    try {
      await this.door.doorJ<Json>(Prisma.sql`
        SELECT payment_outbox_record(${event}::text, ${dedupe}::text,
          ${paymentDeliveryStatus(httpStatus, attempt)}::text, ${attempt}::int,
          ${httpStatus >= 200 && httpStatus < 300 ? null : `http_${httpStatus}`}::text) AS j`);
    } catch { /* the payment outcome itself is already recorded and returned */ }
  }
  private async saveSlots(slots: Record<string, Json>, defaultKey: string,
    why: string, version: number | null) {
    const mirror = slots[defaultKey]
      ?? this.normalizeGateway({}, 'stripe', 'production');
    return this.save('payment.gateway',
      { ...mirror, gateways: slots, default_gateway: defaultKey }, why, version);
  }
  async putPayment(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    this.assertNoCardData(raw);
    const version = parseIfMatch(ifMatch);
    const b = parse(paymentSchema, raw);
    const mpProblem = marketplaceProblem(this.marketplaceOf(b), b.provider);
    if (mpProblem) throw problems.validation(
      [{ path: '/marketplace_seller_id', code: 'marketplace', message: mpProblem }],
      'The payment gateway was not saved: the marketplace split is incomplete.');
    let testedFingerprint = '';
    if (b.enabled) {
      // Enable only after a passing real connection test in that same environment;
      // the passing config fingerprint is stored and re-checked on every use.
      const candidate = await this.paymentCandidate(b);
      const result = await this.probePayment(candidate);
      if (!result.ok) throw problems.validation([{ path: '/provider', code: 'connection_failed', message: result.detail }],
        'The payment gateway was not enabled: the connection test failed, so nothing was saved.');
      testedFingerprint = this.candidateFingerprint(candidate);
    }
    const cur = (await this.setting('payment.gateway')).value;
    const slots = this.gatewaySlots(cur);
    const key = paymentSlotKey(b.provider, b.environment);
    const slot = slots[key];
    const baseUrl = b.base_url ?? defaultPaymentBaseUrl(b.provider, b.environment);
    const envProblem = paymentEnvironmentProblem(b.provider, b.environment, baseUrl, b.secret ?? '');
    if (envProblem) {
      throw problems.validation([{ path: '/environment', code: 'environment_mismatch', message: envProblem }],
        'The payment gateway was not saved: the credentials do not belong to that environment.');
    }
    // Saving a host switch inside the slot without a fresh secret wipes the old sealed
    // secret instead of carrying it to the new host (see storedSecretReusable).
    const reusable = Boolean(slot) && storedSecretReusable(
      jsonStr(slot!.provider), jsonStr(slot!.base_url), b.provider, baseUrl);
    // Wipe is clear_secret while disabled (the Settings wipe button): that one
    // gateway/environment slot goes entirely; every other slot is untouched.
    const wiped = b.clear_secret === true && !b.enabled;
    const gen = Number(slot?.secret_generation ?? (slot?.secret_enc ? 1 : 0));
    const now = new Date().toISOString();
    if (wiped) {
      delete slots[key];
      const remaining = Object.keys(slots).sort();
      if (!remaining.length) {
        // The last slot wiped: the mirror resets to the empty default gateway,
        // with the secret generation moved and the revocation time recorded.
        const mirror = this.normalizeGateway(
          { secret_generation: gen + 1, secret_revoked_at: now }, 'stripe', 'production');
        const saved = await this.save('payment.gateway',
          { ...mirror, gateways: {}, default_gateway: paymentSlotKey('stripe', 'production') },
          b.reason, version);
        return this.paymentDto(saved.value, saved.version);
      }
      const saved = await this.saveSlots(slots, remaining[0]!, b.reason, version);
      return this.paymentDto(saved.value, saved.version);
    }
    const cfg = this.normalizeGateway({
      enabled: b.enabled, provider: b.provider, environment: b.environment,
      base_url: baseUrl, client_id: b.client_id, currency: b.currency.toUpperCase(),
      test_path: b.test_path, checkout_path: b.checkout_path,
      status_path: b.status_path, refund_path: b.refund_path, cancel_path: b.cancel_path,
      settlement_timeout_minutes: b.settlement_timeout_minutes,
      min_amount_minor: b.min_amount_minor, max_amount_minor: b.max_amount_minor,
      allowed_currencies: [...new Set(b.allowed_currencies.map((c) => c.toUpperCase()))],
      allowed_countries: [...new Set(b.allowed_countries.map((c) => c.toUpperCase()))],
      three_d_secure: b.three_d_secure,
      marketplace_enabled: b.marketplace_enabled,
      marketplace_seller_id: b.marketplace_seller_id,
      marketplace_fee_bps: b.marketplace_fee_bps,
      // Disabled saves keep a fingerprint only while the config is unchanged;
      // any edit clears it, so re-enabling always needs a fresh passing test.
      tested_fingerprint: b.enabled ? testedFingerprint
        : slot && jsonStr(slot.tested_fingerprint)
          && this.candidateFingerprint(await this.paymentCandidate(b)) === jsonStr(slot.tested_fingerprint)
          ? jsonStr(slot.tested_fingerprint) : '',
      tested_at: b.enabled ? now : slot?.tested_at ?? null,
      secret_enc: b.clear_secret ? '' : b.secret
        ? this.sealSlot('gateway', b.provider, b.environment, b.secret)
        : reusable ? slot!.secret_enc ?? '' : '',
      webhook_secret_enc: b.clear_webhook_secret ? '' : b.webhook_secret
        ? this.sealSlot('webhook', b.provider, b.environment, b.webhook_secret)
        : reusable ? slot!.webhook_secret_enc ?? '' : '',
      secret_generation: b.secret || b.clear_secret ? gen + 1 : gen,
      secret_rotated_at: b.secret ? now : slot?.secret_rotated_at ?? null,
      secret_revoked_at: b.clear_secret ? now : b.secret ? null : slot?.secret_revoked_at ?? null,
    }, b.provider, b.environment);
    slots[key] = cfg;
    const saved = await this.saveSlots(slots, key, b.reason, version);
    return this.paymentDto(saved.value, saved.version,
      { provider: b.provider, environment: b.environment });
  }
  private slotForAction(cur: Json, provider?: string, environment?: string): { key: string; cfg: Json } {
    const slots = this.gatewaySlots(cur);
    if (provider) {
      const key = paymentSlotKey(provider, environment ?? 'production');
      const cfg = slots[key];
      if (!cfg) throw problems.badRequest(`No ${provider} (${environment ?? 'production'}) gateway is configured.`);
      return { key, cfg };
    }
    const key = jsonStr(cur.default_gateway);
    if (slots[key]) return { key, cfg: slots[key]! };
    const keys = Object.keys(slots).sort();
    if (keys.length === 1) return { key: keys[0]!, cfg: slots[keys[0]!]! };
    throw problems.badRequest('Name the gateway and environment for this action.');
  }
  /**
   * Rotate one slot's sealed payment secret from Settings (activation 50): step-up,
   * reason and If-Match, the new secret must differ from the sealed one and pass the
   * real connection test in that environment before anything is saved; on success the
   * old sealed text is discarded (revoked) and the generation advances. A failed test
   * saves nothing, so the working secret is never lost to a typo. Never returned.
   */
  async rotatePaymentSecret(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    this.assertNoCardData(raw);
    const version = parseIfMatch(ifMatch);
    const b = parse(rotateSecretSchema, raw);
    await this.stepUp.require(auth);
    const cur = (await this.setting('payment.gateway')).value;
    const { key, cfg } = this.slotForAction(cur, b.provider, b.environment);
    const provider = jsonStr(cfg.provider) as PaymentProvider;
    const environment = jsonStr(cfg.environment) as PaymentEnvironment;
    if (!cfg.secret_enc) throw problems.badRequest('No payment secret is stored to rotate. Enter one in Settings first.');
    if (this.unsealSlot('gateway', provider, environment, jsonStr(cfg.secret_enc)) === b.secret) {
      throw problems.validation([{ path: '/secret', code: 'unchanged', message: 'The new secret is the same as the stored one; rotation needs a different secret.' }],
        'The payment secret was not rotated: enter a different secret.');
    }
    const candidate = await this.candidateFromSlot(cfg, provider, environment, b.secret);
    const result = await this.probePayment(candidate);
    if (!result.ok) throw problems.validation([{ path: '/secret', code: 'connection_failed', message: result.detail }],
      'The payment secret was not rotated: the connection test with the new secret failed, so nothing was saved.');
    const slots = this.gatewaySlots(cur);
    slots[key] = this.normalizeGateway({ ...cfg,
      secret_enc: this.sealSlot('gateway', provider, environment, b.secret),
      secret_generation: Number(cfg.secret_generation ?? 1) + 1,
      secret_rotated_at: new Date().toISOString(), secret_revoked_at: null,
      tested_fingerprint: this.candidateFingerprint(candidate),
      tested_at: new Date().toISOString(),
    }, provider, environment);
    const saved = await this.saveSlots(slots, key, b.reason, version);
    return this.paymentDto(saved.value, saved.version, { provider, environment });
  }
  /**
   * Revoke one slot's sealed payment secret from Settings (activation 50): step-up,
   * explicit confirm, reason and If-Match. The sealed text is deleted, that gateway
   * is disabled and its checkout fails closed until a new secret is entered and
   * tested. Other gateways and environments keep working.
   */
  async revokePaymentSecret(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(revokeSecretSchema, raw);
    await this.stepUp.require(auth);
    const cur = (await this.setting('payment.gateway')).value;
    const { key, cfg } = this.slotForAction(cur, b.provider, b.environment);
    const provider = jsonStr(cfg.provider) as PaymentProvider;
    const environment = jsonStr(cfg.environment) as PaymentEnvironment;
    if (!cfg.secret_enc) throw problems.badRequest('No payment secret is stored to revoke.');
    const slots = this.gatewaySlots(cur);
    slots[key] = this.normalizeGateway({ ...cfg, enabled: false, secret_enc: '',
      secret_generation: Number(cfg.secret_generation ?? 1) + 1,
      secret_revoked_at: new Date().toISOString(), tested_fingerprint: '', tested_at: null,
    }, provider, environment);
    const saved = await this.saveSlots(slots, key, b.reason, version);
    return this.paymentDto(saved.value, saved.version, { provider, environment });
  }
  private async invoiceById(invoiceId: string): Promise<Json> {
    const inv = await this.door.doorJ<Json | null>(
      Prisma.sql`SELECT payment_invoice_json(${invoiceId}::uuid) AS j`);
    if (!inv) throw problems.notFound('The invoice does not exist.');
    return inv;
  }
  /**
   * Resolve the gateway slot a payment action runs on: the named provider/environment,
   * else the only enabled slot, else the enabled default. Several enabled slots with
   * no enabled default must be named explicitly - money never picks a gateway by guess.
   */
  private async gatewaySettings(selector?: { provider?: string; environment?: string }) {
    const cur = (await this.setting('payment.gateway')).value;
    const slots = this.gatewaySlots(cur);
    let cfg: Json | undefined;
    if (selector?.provider) {
      const environment = selector.environment
        ?? (Object.values(slots).filter((s) => s.provider === selector.provider
          && s.enabled === true).length === 1
          ? jsonStr(Object.values(slots).find((s) => s.provider === selector.provider
            && s.enabled === true)!.environment)
          : 'production');
      cfg = slots[paymentSlotKey(selector.provider, environment)];
      if (!cfg || cfg.enabled !== true) {
        throw problems.badRequest(
          `The ${selector.provider} (${environment}) payment gateway is off. Enable it in Settings first.`);
      }
    } else {
      const enabled = Object.values(slots).filter((s) => s.enabled === true);
      if (!enabled.length) {
        throw problems.badRequest('The payment gateway is off. Enable it in Settings first.');
      }
      cfg = enabled.length === 1 ? enabled[0]
        : slots[jsonStr(cur.default_gateway)]?.enabled === true
          ? slots[jsonStr(cur.default_gateway)]
          : undefined;
      if (!cfg) {
        throw problems.badRequest(
          'Several payment gateways are enabled; name the provider and environment for this payment.');
      }
    }
    if (!cfg.secret_enc) throw problems.badRequest('The payment secret was revoked or never entered. Rotate in a new secret in Settings first.');
    const provider = jsonStr(cfg.provider) as PaymentProvider;
    const environment = jsonStr(cfg.environment) as PaymentEnvironment;
    const c = await this.candidateFromSlot(cfg, provider, environment);
    const hostProblem = paymentHostProblem(c.provider, c.base_url);
    if (hostProblem) throw problems.badRequest(hostProblem);
    const envProblem = paymentEnvironmentProblem(c.provider, c.environment, c.base_url, c.secret);
    if (envProblem) throw problems.badRequest(envProblem);
    const mpProblem = marketplaceProblem(this.marketplaceOf(c), c.provider);
    if (mpProblem) throw problems.badRequest(mpProblem);
    // The enabled config must be exactly the config that passed the test.
    if (!jsonStr(cfg.tested_fingerprint)
        || this.candidateFingerprint(c) !== jsonStr(cfg.tested_fingerprint)) {
      throw problems.badRequest(
        'The payment gateway config changed after its passing connection test (or was never tested). '
        + 'Test it in Settings and save it enabled again before taking payments.');
    }
    const resolved = await resolveWebhookUrl(c.base_url);
    if ('error' in resolved) throw problems.badRequest(`The payment gateway address was refused: ${resolved.error}`);
    return { cur, cfg, c };
  }
  /** The slot an invoice checkout was created on, so settlement, refund and cancel
   * always talk to the same gateway and environment that took the money. */
  /** The invoice a webhook names, refused when it was checked out on another gateway. */
  private async webhookInvoice(invoiceId: string, ref: string, provider: string, environment: string): Promise<Json> {
    let inv: Json | null = null;
    if (invoiceId) inv = await this.door.doorJ<Json | null>(
      Prisma.sql`SELECT payment_invoice_json(${invoiceId}::uuid) AS j`).catch(() => null);
    if (!inv && ref) inv = await this.door.doorJ<Json | null>(
      Prisma.sql`SELECT payment_invoice_by_ref_json(${ref}::text) AS j`);
    if (!inv) throw problems.notFound('The webhook names no known invoice checkout.');
    const invSlot = this.invoiceSelector(jsonObj(inv.data));
    if ((invSlot.provider && invSlot.provider !== provider)
        || (invSlot.environment && invSlot.environment !== environment)) {
      await this.paymentAlert(String(inv.id), 'payment_settlement_exception',
        'Payment settlement mismatch',
        `A ${provider} (${environment}) webhook named an invoice checked out on `
        + `${invSlot.provider} (${invSlot.environment ?? 'production'}); nothing was settled.`);
      throw problems.badRequest('The webhook gateway does not match the invoice checkout gateway.');
    }
    return inv;
  }
  private invoiceSelector(data: Json): { provider?: string; environment?: string } {
    const provider = jsonStr(data.gateway_provider);
    return provider
      ? { provider, environment: jsonStr(data.gateway_environment) || undefined }
      : {};
  }
  private async paypalToken(c: Awaited<ReturnType<ActivationService['paymentCandidate']>>): Promise<string> {
    const tokenRes = await this.gatewayCall(c.base_url, '/v1/oauth2/token', {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${c.client_id}:${c.secret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials',
    });
    const token = ((): { access_token?: string } => { try { return JSON.parse(tokenRes.text); } catch { return {}; } })();
    if (!tokenRes.ok || !token.access_token) throw problems.badRequest(`PayPal refused the credentials (${tokenRes.status}).`);
    return token.access_token;
  }
  /**
   * Create a real checkout for one approved invoice of the existing Invoices register
   * (activation 33): amount and currency come from the invoice itself, never the caller;
   * the idempotency key is passed to the provider and recorded on the invoice, so a
   * repeat with the same key returns the same session instead of a second payment.
   * success/cancel URLs are display only and never prove payment; settlement is the
   * signed webhook or the status query below.
   */
  async checkout(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    this.assertNoCardData(raw);
    const b = parse(checkoutSchema, raw);
    const { c } = await this.gatewaySettings(
      b.provider ? { provider: b.provider, environment: b.environment } : undefined);
    const inv = await this.invoiceById(b.invoice_id);
    const data = jsonObj(inv.data);
    if (data.settlement_state === 'paid') {
      throw problems.badRequest('This invoice is already settled as paid through the gateway.');
    }
    // A repeat of the same request returns the live session only while it is still
    // pending; a failed, cancelled or excepted attempt never replays its dead URL,
    // so the invoice can be checked out again.
    if (data.gateway_idempotency_key === b.idempotency_key && data.gateway_url
        && data.settlement_state === 'pending') {
      return { id: data.gateway_ref ?? null, url: data.gateway_url, provider: c.provider,
        environment: c.environment, invoice_id: b.invoice_id,
        settlement_state: 'pending', duplicate: true };
    }
    const checkoutAt = Date.parse(String(data.gateway_checkout_at ?? ''));
    const timedOut = Number.isFinite(checkoutAt)
      && Date.now() - checkoutAt > c.settlement_timeout_minutes * 60_000;
    if (data.settlement_state === 'pending' && data.gateway_ref && !timedOut) {
      throw problems.badRequest('This invoice already has a pending checkout. Check its settlement status before creating another.');
    }
    if (data.settlement_state === 'pending' && data.gateway_ref && timedOut) {
      // The settlement timeout is the admin's bound on a pending session: ask the
      // provider first, and only supersede a session it still reports as pending.
      const checked = await this.querySettlement(b.invoice_id);
      if (checked.settlement_state === 'paid') {
        throw problems.badRequest('This invoice is already settled as paid through the gateway.');
      }
      if (checked.settlement_state === 'pending') {
        await this.applySettlement(b.invoice_id, String(data.gateway_ref), 'cancelled',
          null, null, 'settlement_timeout', null);
      }
    }
    // Reusing the key of a dead attempt would replay that session at the provider,
    // so a fresh attempt after failure/cancellation/timeout gets a derived key.
    const idempotencyKey = data.gateway_idempotency_key === b.idempotency_key && data.gateway_ref
      ? `${b.idempotency_key}-${String(data.gateway_ref)}`.slice(0, 128)
      : b.idempotency_key;
    if (data.invoice_state !== 'Approved' || inv.record_state !== 'approved') {
      throw problems.badRequest('Only an approved invoice can be paid through the gateway.');
    }
    const amount = Number(data.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw problems.badRequest('The invoice amount is not payable.');
    const currency = String(data.currency ?? c.currency).toUpperCase();
    const minor = amountMinor(amount, currency);
    // Amount, currency and country limits of this slot, checked on the server from
    // the invoice record itself before the provider is ever called.
    const country = String(data.billing_country ?? data.country
      ?? data.customer_country ?? data.payer_country ?? '').toUpperCase();
    const limitProblem = paymentLimitsProblem(c, minor, currency, country);
    if (limitProblem) throw problems.badRequest(limitProblem);
    const description = `Invoice ${String(data.invoice_no ?? b.invoice_id)}`;
    let res: { status: number; ok: boolean; text: string };
    if (c.provider === 'stripe') {
      const form = new URLSearchParams({
        mode: 'payment', success_url: b.success_url, cancel_url: b.cancel_url,
        'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': currency.toLowerCase(),
        'line_items[0][price_data][unit_amount]': String(minor),
        'line_items[0][price_data][product_data][name]': description,
        'metadata[invoice_id]': b.invoice_id, 'metadata[idempotency_key]': idempotencyKey,
        // Session metadata does not reach the PaymentIntent or its charge, so repeat
        // it there: payment_intent and charge.refunded webhooks then name the invoice.
        'payment_intent_data[metadata][invoice_id]': b.invoice_id,
        'payment_intent_data[metadata][idempotency_key]': idempotencyKey,
        'metadata[environment]': c.environment,
      });
      // 3D Secure policy of this slot: required forces the challenge on card
      // payments, when_supported asks Stripe to apply it where the card supports it.
      for (const [k, v] of Object.entries(marketplaceStripeFields(minor, this.marketplaceOf(c)))) form.set(k, v);
      const threeDSecure = stripeThreeDSecure(c.three_d_secure);
      if (threeDSecure) {
        form.set('payment_method_options[card][request_three_d_secure]', threeDSecure);
        if (c.three_d_secure === 'required') form.set('payment_method_types[0]', 'card');
      }
      res = await this.gatewayCall(c.base_url, '/v1/checkout/sessions', {
        method: 'POST', timeoutMs: 20_000,
        headers: { Authorization: `Bearer ${c.secret}`, 'Content-Type': 'application/x-www-form-urlencoded',
          'Idempotency-Key': idempotencyKey }, body: form.toString(),
      });
    } else if (c.provider === 'paypal') {
      const token = await this.paypalToken(c);
      res = await this.gatewayCall(c.base_url, '/v2/checkout/orders', {
        method: 'POST', timeoutMs: 20_000,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
          'PayPal-Request-Id': idempotencyKey },
        body: JSON.stringify({ intent: 'CAPTURE', purchase_units: [{ description,
          custom_id: b.invoice_id,
          amount: { currency_code: currency, value: paypalAmount(minor, currency) },
          ...marketplacePaypalUnit(minor, currency, this.marketplaceOf(c), paypalAmount) }],
          application_context: { return_url: b.success_url, cancel_url: b.cancel_url } }),
      });
    } else {
      res = await this.gatewayCall(c.base_url, c.checkout_path, {
        method: 'POST', timeoutMs: 20_000,
        headers: { Authorization: `Bearer ${c.secret}`, 'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ invoice_id: b.invoice_id, idempotency_key: idempotencyKey,
          amount_minor: minor, currency, description, environment: c.environment,
          three_d_secure: c.three_d_secure,
          marketplace: this.marketplaceOf(c).enabled
            ? { seller_id: c.marketplace_seller_id,
                ...marketplaceSplit(minor, this.marketplaceOf(c)) } : null,
          success_url: b.success_url, cancel_url: b.cancel_url }),
      });
    }
    const out = ((): Json => { try { return JSON.parse(res.text); } catch { return {}; } })();
    if (!res.ok || !out.id
        || !(out.url ?? jsonArr(out.links).find((l) => l.rel === 'approve')?.href)) {
      await this.paymentOutbox('checkout_failed', `checkout:${idempotencyKey}`, res.status);
      await this.paymentAlert(b.invoice_id, 'payment_checkout_failed',
        'Payment checkout failed',
        `${c.provider} (${c.environment}) refused the checkout for invoice `
        + `${String(data.invoice_no ?? b.invoice_id)} (${res.status}).`);
      throw problems.badRequest(res.ok
        ? 'The gateway created no payment URL.'
        : `The gateway refused the checkout (${res.status}).`);
    }
    const url = out.url ?? jsonArr(out.links).find((l) => l.rel === 'approve')?.href ?? null;
    const recorded = await this.door.doorJ<Json>(Prisma.sql`
      SELECT payment_checkout_record(${b.invoice_id}::uuid, ${idempotencyKey}::text,
        ${String(out.id)}::text, ${minor}::bigint, ${currency}::text, ${String(url)}::text,
        ${c.provider}::text, ${c.environment}::text, ${c.three_d_secure}::text) AS j`);
    if (recorded.duplicate === true && recorded.gateway_ref !== String(out.id)) {
      throw problems.badRequest('This invoice already has a pending checkout. Check its settlement status before creating another.');
    }
    await this.paymentOutbox(this.marketplaceOf(c).enabled ? 'marketplace_checkout' : 'checkout_created',
      `checkout:${idempotencyKey}`, res.status);
    return { id: String(out.id), url: String(url), provider: c.provider,
      marketplace: this.marketplaceOf(c).enabled
        ? { seller_id: c.marketplace_seller_id, ...marketplaceSplit(minor, this.marketplaceOf(c)) } : null,
      environment: c.environment, three_d_secure: c.three_d_secure,
      invoice_id: b.invoice_id,
      settlement_state: recorded.settlement_state ?? 'pending', duplicate: recorded.duplicate === true };
  }
  private async applySettlement(invoiceId: string, ref: string, state: string,
    minor: number | null, currency: string | null, source: string, eventId: string | null): Promise<Json> {
    return this.door.doorJ<Json>(Prisma.sql`
      SELECT payment_settlement_apply(${invoiceId}::uuid, ${ref}::text, ${state}::text,
        ${minor}::bigint, ${currency}::text, ${source}::text, ${eventId}::text) AS j`);
  }
  /** Ask the gateway for the settlement state of an invoice checkout and apply it once. */
  async settlementStatus(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(settlementStatusSchema, raw);
    return this.querySettlement(b.invoice_id);
  }
  private async querySettlement(invoiceId: string) {
    const inv = await this.invoiceById(invoiceId);
    const data = jsonObj(inv.data);
    // Settlement is read from the gateway/environment that created the checkout,
    // even if another gateway has since become the default.
    const { c } = await this.gatewaySettings(this.invoiceSelector(data));
    const ref = String(data.gateway_ref ?? '');
    if (!ref) throw problems.badRequest('This invoice has no gateway checkout to check.');
    let res: { status: number; ok: boolean; text: string };
    if (c.provider === 'stripe') {
      res = await this.gatewayCall(c.base_url, `/v1/checkout/sessions/${encodeURIComponent(ref)}`,
        { headers: { Authorization: `Bearer ${c.secret}` } });
    } else if (c.provider === 'paypal') {
      const token = await this.paypalToken(c);
      res = await this.gatewayCall(c.base_url, `/v2/checkout/orders/${encodeURIComponent(ref)}`,
        { headers: { Authorization: `Bearer ${token}` } });
      const order = ((): Json => { try { return JSON.parse(res.text); } catch { return {}; } })();
      if (res.ok && String(order.status).toUpperCase() === 'APPROVED') {
        res = await this.gatewayCall(c.base_url, `/v2/checkout/orders/${encodeURIComponent(ref)}/capture`, {
          method: 'POST', timeoutMs: 20_000,
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
            'PayPal-Request-Id': String(data.gateway_idempotency_key ?? ref) },
          body: '{}',
        });
      }
    } else {
      res = await this.gatewayCall(c.base_url,
        `${c.status_path}/${encodeURIComponent(ref)}`,
        { headers: { Authorization: `Bearer ${c.secret}` } });
    }
    const out = ((): Json => { try { return JSON.parse(res.text); } catch { return {}; } })();
    if (!res.ok) throw problems.badRequest(`The gateway refused the status query (${res.status}).`);
    const unit = jsonArr(out.purchase_units)[0];
    const unitAmount = jsonObj(unit?.amount);
    const capture = jsonArr(jsonObj(unit?.payments).captures)[0];
    const captureAmount = jsonObj(capture?.amount);
    let state = settlementStateOf(c.provider, out);
    let refundedMinor: number | null = null;
    // A refunded PayPal capture leaves the order COMPLETED, so the capture state,
    // not the order state, is the settlement truth for a refund.
    if (String(capture?.status ?? '').toUpperCase() === 'REFUNDED') {
      state = 'refunded';
      if (captureAmount.value) {
        refundedMinor = amountMinor(Number(captureAmount.value),
          String(captureAmount.currency_code ?? data.gateway_currency ?? c.currency));
      }
    }
    // A refunded Stripe charge leaves the checkout session complete/paid, so a
    // paid session is checked against its PaymentIntent's latest charge.
    if (c.provider === 'stripe' && state === 'paid' && typeof out.payment_intent === 'string') {
      const piRes = await this.gatewayCall(c.base_url,
        `/v1/payment_intents/${encodeURIComponent(out.payment_intent)}?expand[]=latest_charge`,
        { headers: { Authorization: `Bearer ${c.secret}` } });
      const pi = ((): Json => { try { return JSON.parse(piRes.text); } catch { return {}; } })();
      const charge = jsonObj(pi.latest_charge);
      if (piRes.ok && charge.refunded === true && typeof charge.amount_refunded === 'number') {
        state = 'refunded'; refundedMinor = charge.amount_refunded;
      }
    }
    const minor = refundedMinor ?? (typeof out.amount_total === 'number' ? out.amount_total
      : typeof out.amount_received === 'number' ? out.amount_received
      : typeof out.amount_minor === 'number' ? out.amount_minor
      : unitAmount.value ? amountMinor(Number(unitAmount.value), String(unitAmount.currency_code ?? data.gateway_currency ?? c.currency))
      : null);
    const currency = String(out.currency ?? out.currency_code ?? captureAmount.currency_code
      ?? unitAmount.currency_code ?? data.gateway_currency ?? c.currency).toUpperCase();
    const applied = await this.applySettlement(invoiceId, ref, state, minor, currency, 'status_query', null);
    return { invoice_id: invoiceId, provider: c.provider, environment: c.environment,
      gateway_ref: ref,
      settlement_state: String(applied.settlement_state ?? state), duplicate: applied.duplicate === true };
  }
  /**
   * Signed payment webhook (activation 33). Public route, authenticated only by the
   * sealed webhook secret signature; an unsigned, stale or mismatched event changes
   * nothing. Event ids are deduplicated on the invoice itself.
   */
  async paymentWebhook(rawBody: Buffer | undefined,
    headers: Record<string, string | string[] | undefined>,
    selector?: { provider?: string; environment?: string }) {
    const cur = (await this.setting('payment.gateway')).value;
    const slots = this.gatewaySlots(cur);
    // The slot route names its gateway/environment; the legacy route resolves the
    // default slot. A test webhook secret can never settle a production invoice:
    // the invoice's recorded slot must match the slot whose signature verified.
    const slotKey = selector?.provider
      ? paymentSlotKey(selector.provider, selector.environment ?? 'production')
      : jsonStr(cur.default_gateway) || Object.keys(slots).sort()[0] || '';
    const slot = slots[slotKey];
    const provider = selector?.provider ?? jsonStr(slot?.provider, jsonStr(cur.provider, 'stripe'));
    const environment = selector?.environment ?? jsonStr(slot?.environment, 'production');
    if (provider === 'paypal') {
      // PayPal does not sign webhooks with the sealed secret, so the payload is only
      // a hint naming the invoice; settlement is read back from PayPal itself with
      // the sealed credentials and applied from that answer alone. A forged webhook
      // can therefore trigger a status query, never a payment.
      const event = ((): Json => { try { return JSON.parse(rawBody?.toString('utf8') ?? ''); } catch { return {}; } })();
      const obj = event.resource !== undefined ? jsonObj(event.resource) : event;
      const unit = jsonArr(obj.purchase_units)[0];
      const invoiceId = String(unit?.custom_id ?? obj.custom_id ?? event.invoice_id ?? '');
      const ref = String(jsonObj(jsonObj(obj.supplementary_data).related_ids).order_id ?? obj.id ?? '');
      const inv = await this.webhookInvoice(invoiceId, ref, provider, environment);
      const applied = await this.querySettlement(String(inv.id));
      return { received: true, ...applied };
    }
    const webhookEnc = jsonStr(slot?.webhook_secret_enc) || jsonStr(cur.webhook_secret_enc);
    if (!webhookEnc) throw problems.badRequest('No webhook secret is stored. Enter one in Settings first.');
    const raw = rawBody?.toString('utf8') ?? '';
    const secret = this.unsealSlot('webhook', provider, environment, webhookEnc);
    if (!verifyPaymentWebhook(provider, secret, raw, headers)) {
      await this.paymentAlert(null, 'payment_webhook_refused',
        'Payment webhook refused',
        `A ${provider} (${environment}) webhook failed signature verification and changed nothing.`);
      throw problems.badRequest('The webhook signature was refused.');
    }
    const event = ((): Json => { try { return JSON.parse(raw); } catch { return {}; } })();
    const obj = jsonObj(jsonObj(event.data).object ?? event.resource ?? event);
    const ref = String(obj.id ?? event.gateway_ref ?? '');
    const invoiceId = String(jsonObj(obj.metadata).invoice_id ?? obj.custom_id ?? event.invoice_id ?? '');
    const inv = await this.webhookInvoice(invoiceId, ref, provider, environment);
    const unit = jsonArr(obj.purchase_units)[0];
    const objAmount = jsonObj(obj.amount);
    const unitAmount = jsonObj(unit?.amount);
    const minor = typeof obj.amount_refunded === 'number' && obj.refunded === true ? obj.amount_refunded
      : typeof obj.amount_total === 'number' ? obj.amount_total
      : typeof obj.amount_received === 'number' ? obj.amount_received
      : typeof obj.amount_minor === 'number' ? obj.amount_minor
      : typeof objAmount.value === 'string' ? amountMinor(Number(objAmount.value), String(objAmount.currency_code ?? 'USD'))
      : unitAmount.value ? amountMinor(Number(unitAmount.value), String(unitAmount.currency_code ?? 'USD'))
      : null;
    const currency = String(obj.currency ?? obj.currency_code ?? objAmount.currency_code
      ?? unitAmount.currency_code ?? '').toUpperCase() || null;
    // Stripe PaymentIntent/charge events carry their own pi_/ch_ id, not the
    // checkout session ref stored on the invoice; their signed invoice metadata
    // is the identity, so they settle against the stored session ref. A session
    // event naming another session still mismatches and becomes an exception.
    const eventType = String(event.type ?? event.event_type ?? '').toLowerCase();
    if (eventType.includes('dispute')) {
      const disputeId = String(obj.id ?? event.dispute_id ?? '');
      const state = disputeStateOf(provider, { ...obj, type: eventType });
      const recorded = await this.door.doorJ<Json>(Prisma.sql`
        SELECT payment_dispute_record(${String(inv.id)}::uuid, ${disputeId}::text,
          ${state}::text, ${typeof obj.amount === 'number' ? obj.amount : null}::bigint,
          ${String(obj.currency ?? '').toUpperCase()}::text,
          ${'Provider dispute webhook ' + eventType}::text) AS j`);
      return { received: true, invoice_id: String(inv.id), dispute_id: disputeId,
        dispute_state: state, duplicate: recorded.duplicate === true };
    }
    const storedRef = jsonStr(jsonObj(inv.data).gateway_ref);
    const effectiveRef = provider === 'stripe' && /^(pi_|ch_)/.test(ref) && storedRef ? storedRef : ref;
    const applied = await this.applySettlement(String(inv.id), effectiveRef || storedRef,
      settlementStateOf(provider, { ...obj, type: event.type ?? null }), minor, currency, 'webhook',
      event.id ? String(event.id) : null);
    return { received: true, invoice_id: String(inv.id), ...applied };
  }

  /**
   * Refund a settled invoice payment from Settings (SEC27-20261221-01): admin.settings
   * edit, a fresh step-up, explicit confirm and a reason. The amount defaults to the
   * whole remaining refundable sum and can never exceed it; the provider call carries
   * a deterministic idempotency key, and payment_action_record validates the state
   * transition, accumulates partial refunds and audits actor, amount and reason.
   * A provider refusal alerts the System Admins and changes nothing locally.
   */
  async refundPayment(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    this.assertNoCardData(raw);
    const b = parse(refundSchema, raw);
    await this.stepUp.require(auth);
    const inv = await this.invoiceById(b.invoice_id);
    const data = jsonObj(inv.data);
    const state = jsonStr(data.settlement_state);
    if (!['paid', 'partially_refunded'].includes(state)) {
      throw problems.badRequest('Only a paid invoice payment can be refunded.');
    }
    const total = Number(data.gateway_amount_minor ?? 0);
    const already = Number(data.refunded_amount_minor ?? 0);
    const remaining = total - already;
    const amount = b.amount_minor ?? remaining;
    if (!Number.isSafeInteger(total) || total <= 0 || amount <= 0 || amount > remaining) {
      throw problems.badRequest(
        `The refund amount must be between 1 and the remaining ${remaining} minor units.`);
    }
    const currency = jsonStr(data.gateway_currency).toUpperCase();
    const ref = jsonStr(data.gateway_ref);
    if (!ref || !currency) throw problems.badRequest('This invoice has no gateway payment to refund.');
    const { c } = await this.gatewaySettings(this.invoiceSelector(data));
    const idempotencyKey = `refund-${b.invoice_id}-${already + amount}`.slice(0, 128);
    let res: { status: number; ok: boolean; text: string };
    if (c.provider === 'stripe') {
      const sessionRes = await this.gatewayCall(c.base_url,
        `/v1/checkout/sessions/${encodeURIComponent(ref)}`,
        { headers: { Authorization: `Bearer ${c.secret}` } });
      const session = ((): Json => { try { return JSON.parse(sessionRes.text); } catch { return {}; } })();
      const paymentIntent = typeof session.payment_intent === 'string'
        ? session.payment_intent : jsonStr(jsonObj(session.payment_intent).id);
      if (!sessionRes.ok || !paymentIntent) {
        await this.paymentAlert(b.invoice_id, 'payment_refund_failed',
          'Payment refund failed',
          `Stripe (${c.environment}) named no payment intent for invoice `
          + `${String(data.invoice_no ?? b.invoice_id)}; nothing was refunded.`);
        throw problems.badRequest('Stripe named no payment intent for this checkout.');
      }
      const form = new URLSearchParams({
        payment_intent: paymentIntent, amount: String(amount),
        reason: 'requested_by_customer',
        'metadata[invoice_id]': b.invoice_id, 'metadata[refund_reason]': b.reason.slice(0, 200),
      });
      res = await this.gatewayCall(c.base_url, '/v1/refunds', {
        method: 'POST', timeoutMs: 20_000,
        headers: { Authorization: `Bearer ${c.secret}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Idempotency-Key': idempotencyKey }, body: form.toString(),
      });
    } else if (c.provider === 'paypal') {
      const token = await this.paypalToken(c);
      const orderRes = await this.gatewayCall(c.base_url,
        `/v2/checkout/orders/${encodeURIComponent(ref)}`,
        { headers: { Authorization: `Bearer ${token}` } });
      const order = ((): Json => { try { return JSON.parse(orderRes.text); } catch { return {}; } })();
      const capture = jsonArr(jsonObj(jsonArr(order.purchase_units)[0]?.payments).captures)[0];
      const captureId = jsonStr(capture?.id);
      if (!orderRes.ok || !captureId) {
        await this.paymentAlert(b.invoice_id, 'payment_refund_failed',
          'Payment refund failed',
          `PayPal (${c.environment}) named no capture for invoice `
          + `${String(data.invoice_no ?? b.invoice_id)}; nothing was refunded.`);
        throw problems.badRequest('PayPal named no capture for this order.');
      }
      res = await this.gatewayCall(c.base_url,
        `/v2/payments/captures/${encodeURIComponent(captureId)}/refund`, {
          method: 'POST', timeoutMs: 20_000,
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
            'PayPal-Request-Id': idempotencyKey },
          body: JSON.stringify({ amount: { value: paypalAmount(amount, currency),
            currency_code: currency }, custom_id: b.invoice_id,
            note_to_payer: b.reason.slice(0, 255) }),
        });
    } else {
      res = await this.gatewayCall(c.base_url, c.refund_path, {
        method: 'POST', timeoutMs: 20_000,
        headers: { Authorization: `Bearer ${c.secret}`, 'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ invoice_id: b.invoice_id, gateway_ref: ref,
          amount_minor: amount, currency, reason: b.reason,
          idempotency_key: idempotencyKey, environment: c.environment }),
      });
    }
    const out = ((): Json => { try { return JSON.parse(res.text); } catch { return {}; } })();
    if (!res.ok) {
      await this.paymentAlert(b.invoice_id, 'payment_refund_failed',
        'Payment refund failed',
        `${c.provider} (${c.environment}) refused the refund of ${amount} ${currency} `
        + `for invoice ${String(data.invoice_no ?? b.invoice_id)} (${res.status}).`);
      throw problems.badRequest(`The gateway refused the refund (${res.status}).`);
    }
    const providerRef = jsonStr(out.id) || idempotencyKey;
    const recorded = await this.door.doorJ<Json>(Prisma.sql`
      SELECT payment_action_record(${b.invoice_id}::uuid, 'refund'::text,
        ${amount}::bigint, ${currency}::text, ${b.reason}::text,
        ${providerRef}::text) AS j`);
    return { invoice_id: b.invoice_id, provider: c.provider, environment: c.environment,
      refund_ref: providerRef, amount_minor: amount, currency,
      refunded_amount_minor: Number(recorded.refunded_amount_minor ?? already + amount),
      settlement_state: String(recorded.settlement_state ?? 'refunded') };
  }

  /** List native Stripe/PayPal disputes (package 41), cursor-paged, no 100 cap. */
  async listDisputes(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(disputeListSchema, raw);
    const { c } = await this.gatewaySettings({ provider: b.provider, environment: b.environment });
    let res: { status: number; ok: boolean; text: string };
    if (c.provider === 'stripe') {
      const q = new URLSearchParams({ limit: String(b.limit) });
      if (b.cursor) q.set('starting_after', b.cursor);
      res = await this.gatewayCall(c.base_url, `/v1/disputes?${q.toString()}`,
        { headers: { Authorization: `Bearer ${c.secret}` } });
    } else if (c.provider === 'paypal') {
      const token = await this.paypalToken(c);
      const q = new URLSearchParams({ page_size: String(b.limit) });
      if (b.cursor) q.set('next_page_token', b.cursor);
      res = await this.gatewayCall(c.base_url, `/v1/customer/disputes?${q.toString()}`,
        { headers: { Authorization: `Bearer ${token}` } });
    } else {
      throw problems.badRequest('Disputes are native for Stripe and PayPal; the generic gateway has no dispute API.');
    }
    const out = ((): Json => { try { return JSON.parse(res.text); } catch { return {}; } })();
    if (!res.ok) throw problems.badRequest(`The gateway refused the dispute list (${res.status}).`);
    const page = normaliseDisputePage(c.provider, out);
    return { provider: c.provider, environment: c.environment, ...page };
  }

  /**
   * Accept a dispute or submit evidence from Settings: admin edit, step-up,
   * confirm and reason, deterministic idempotency, then the outcome is
   * recorded on the invoice through payment_dispute_record with an alert.
   */
  async disputeAction(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    this.assertNoCardData(raw);
    const b = parse(disputeActionSchema, raw);
    await this.stepUp.require(auth);
    if (b.action === 'evidence' && b.evidence_text.length < 3) {
      throw problems.badRequest('Evidence text is required to submit evidence.');
    }
    const inv = await this.invoiceById(b.invoice_id);
    const data = jsonObj(inv.data);
    const { c } = await this.gatewaySettings(this.invoiceSelector(data));
    if (c.provider === 'generic') {
      throw problems.badRequest('Disputes are native for Stripe and PayPal; the generic gateway has no dispute API.');
    }
    const req = disputeRequest(c.provider, b.action, b.dispute_id, b.evidence_text);
    const idempotencyKey = `dispute-${b.dispute_id}-${b.action}`.slice(0, 128);
    const headers: Record<string, string> = { 'Content-Type': req.contentType };
    if (c.provider === 'stripe') {
      headers.Authorization = `Bearer ${c.secret}`;
      headers['Idempotency-Key'] = idempotencyKey;
    } else {
      headers.Authorization = `Bearer ${await this.paypalToken(c)}`;
      headers['PayPal-Request-Id'] = idempotencyKey;
    }
    const res = await this.gatewayCall(c.base_url, req.path,
      { method: 'POST', timeoutMs: 20_000, headers, body: req.body });
    const out = ((): Json => { try { return JSON.parse(res.text); } catch { return {}; } })();
    if (!res.ok) {
      await this.paymentAlert(b.invoice_id, 'payment_dispute_failed',
        'Payment dispute action failed',
        `${c.provider} (${c.environment}) refused dispute ${b.action} ${b.dispute_id} (${res.status}).`);
      throw problems.badRequest(`The gateway refused the dispute action (${res.status}).`);
    }
    const state = b.action === 'accept' ? 'accepted' : disputeStateOf(c.provider, out);
    const recorded = await this.door.doorJ<Json>(Prisma.sql`
      SELECT payment_dispute_record(${b.invoice_id}::uuid, ${b.dispute_id}::text,
        ${state}::text, ${typeof out.amount === 'number' ? out.amount : null}::bigint,
        ${jsonStr(data.gateway_currency).toUpperCase()}::text, ${b.reason}::text) AS j`);
    return { invoice_id: b.invoice_id, provider: c.provider, environment: c.environment,
      dispute_id: b.dispute_id, dispute_state: state,
      duplicate: recorded.duplicate === true };
  }
  /**
   * Cancel a pending checkout from Settings (SEC27-20261221-01): same permission,
   * step-up, confirm and reason as a refund. Stripe expires the session, a generic
   * gateway is called on its cancel path, and a PayPal order that was never captured
   * is cancelled locally (no money moved). A paid payment is refunded, never cancelled.
   */
  async cancelPayment(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    this.assertNoCardData(raw);
    const b = parse(cancelCheckoutSchema, raw);
    await this.stepUp.require(auth);
    const inv = await this.invoiceById(b.invoice_id);
    const data = jsonObj(inv.data);
    if (jsonStr(data.settlement_state) !== 'pending') {
      throw problems.badRequest('Only a pending checkout can be cancelled; a paid payment is refunded instead.');
    }
    const ref = jsonStr(data.gateway_ref);
    if (!ref) throw problems.badRequest('This invoice has no gateway checkout to cancel.');
    const { c } = await this.gatewaySettings(this.invoiceSelector(data));
    if (c.provider === 'stripe') {
      const res = await this.gatewayCall(c.base_url,
        `/v1/checkout/sessions/${encodeURIComponent(ref)}/expire`, {
          method: 'POST', timeoutMs: 20_000,
          headers: { Authorization: `Bearer ${c.secret}`,
            'Content-Type': 'application/x-www-form-urlencoded' }, body: '',
        });
      if (!res.ok) {
        await this.paymentAlert(b.invoice_id, 'payment_cancel_failed',
          'Payment cancellation failed',
          `Stripe (${c.environment}) refused to expire the checkout for invoice `
          + `${String(data.invoice_no ?? b.invoice_id)} (${res.status}).`);
        throw problems.badRequest(`The gateway refused the cancellation (${res.status}).`);
      }
    } else if (c.provider === 'generic') {
      const res = await this.gatewayCall(c.base_url, c.cancel_path, {
        method: 'POST', timeoutMs: 20_000,
        headers: { Authorization: `Bearer ${c.secret}`, 'Content-Type': 'application/json',
          'Idempotency-Key': `cancel-${b.invoice_id}-${ref}`.slice(0, 128) },
        body: JSON.stringify({ invoice_id: b.invoice_id, gateway_ref: ref,
          reason: b.reason, environment: c.environment }),
      });
      if (!res.ok) {
        await this.paymentAlert(b.invoice_id, 'payment_cancel_failed',
          'Payment cancellation failed',
          `The generic gateway (${c.environment}) refused to cancel the checkout for invoice `
          + `${String(data.invoice_no ?? b.invoice_id)} (${res.status}).`);
        throw problems.badRequest(`The gateway refused the cancellation (${res.status}).`);
      }
    } else {
      // PayPal: an uncaptured order holds no money, so cancelling is local; a
      // captured order is paid and must go through refund instead.
      const token = await this.paypalToken(c);
      const orderRes = await this.gatewayCall(c.base_url,
        `/v2/checkout/orders/${encodeURIComponent(ref)}`,
        { headers: { Authorization: `Bearer ${token}` } });
      const order = ((): Json => { try { return JSON.parse(orderRes.text); } catch { return {}; } })();
      const capture = jsonArr(jsonObj(jsonArr(order.purchase_units)[0]?.payments).captures)[0];
      if (orderRes.ok && capture && jsonStr(capture.status).toUpperCase() === 'COMPLETED') {
        throw problems.badRequest('This PayPal order was captured; refund it instead of cancelling.');
      }
    }
    const currency = jsonStr(data.gateway_currency).toUpperCase() || c.currency;
    const recorded = await this.door.doorJ<Json>(Prisma.sql`
      SELECT payment_action_record(${b.invoice_id}::uuid, 'cancel'::text,
        ${null}::bigint, ${currency}::text, ${b.reason}::text, ${ref}::text) AS j`);
    return { invoice_id: b.invoice_id, provider: c.provider, environment: c.environment,
      gateway_ref: ref,
      settlement_state: String(recorded.settlement_state ?? 'cancelled') };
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
  private licenseDto(value: Json, version: number, keyFileWritten?: boolean) {
    let fingerprint: string | null = null;
    const pem = this.licensePem(value);
    if (pem) { try { fingerprint = publicKeyFingerprint(pem); } catch { fingerprint = null; } }
    return { enabled: value.enabled === true, has_key: Boolean(pem), fingerprint, version,
      ...(keyFileWritten === undefined ? {} : { key_file_written: keyFileWritten }) };
  }
  /** Transport the screen-entered public key to the fixed verifier path
   * (/etc/sham, fingerprint beside it). Best effort: the sealed setting is
   * the truth; the shell verifier fails closed while the file is absent. */
  private writeVendorKeyFile(pem: string): boolean {
    try {
      if (!pem) return false;
      mkdirSync('/etc/sham', { recursive: true });
      writeFileSync('/etc/sham/trusted-update-key.pub', `${pem.trim()}\n`, { mode: 0o644 });
      writeFileSync('/etc/sham/trusted-update-key.fingerprint',
        `${publicKeyFingerprint(pem)}\n`, { mode: 0o644 });
      writeFileSync('/etc/sham/integrity-public-key.pub', `${pem.trim()}\n`, { mode: 0o644 });
      writeFileSync('/etc/sham/integrity-public-key.fingerprint',
        `${publicKeyFingerprint(pem)}\n`, { mode: 0o644 });
      return true;
    } catch { return false; }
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
        Prisma.sql`SELECT sales_update_trust_settings_state() AS j`).catch(() => null);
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
        Prisma.sql`SELECT license_signed_state() AS j`).catch(() => null);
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
    return this.licenseDto(saved.value, saved.version, this.writeVendorKeyFile(pem));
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

  @Get('payment')
  async getPayment(@Query('provider') provider: string | undefined,
    @Query('environment') environment: string | undefined,
    @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getPayment({ provider, environment });
    res.setHeader('ETag', etagHeader(r.version)); return r;
  }
  @Put('payment')
  async putPayment(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putPayment(ifMatch, body); res.setHeader('ETag', etagHeader(r.version)); return r;
  }
  @Post('payment/test') @HttpCode(200)
  testPayment(@Body() body: unknown) { return this.svc.testPayment(body); }
  @Delete('payment') @HttpCode(200)
  deletePayment(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.deletePaymentSettings(auth, body);
  }
  @Post('payment/rotate-secret') @HttpCode(200)
  async rotatePaymentSecret(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.rotatePaymentSecret(auth, ifMatch, body); res.setHeader('ETag', etagHeader(r.version)); return r;
  }
  @Post('payment/revoke-secret') @HttpCode(200)
  async revokePaymentSecret(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.revokePaymentSecret(auth, ifMatch, body); res.setHeader('ETag', etagHeader(r.version)); return r;
  }
  @Post('payment/checkout') @HttpCode(200)
  checkout(@Body() body: unknown) { return this.svc.checkout(body); }
  @Post('payment/settlement/status') @HttpCode(200)
  settlementStatus(@Body() body: unknown) { return this.svc.settlementStatus(body); }
  @Post('payment/refund') @HttpCode(200)
  refundPayment(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.refundPayment(auth, body);
  }
  @Post('payment/disputes/list') @HttpCode(200)
  listDisputes(@Body() body: unknown) { return this.svc.listDisputes(body); }
  @Post('payment/disputes/action') @HttpCode(200)
  disputeAction(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.disputeAction(auth, body);
  }
  @Post('payment/cancel') @HttpCode(200)
  cancelPayment(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.cancelPayment(auth, body);
  }
  @Public()
  @Post('payment/webhook') @HttpCode(200)
  paymentWebhook(@Req() req: Request & { rawBody?: Buffer }) {
    return this.svc.paymentWebhook(req.rawBody, req.headers);
  }
  @Public()
  @Post('payment/webhook/:provider/:environment') @HttpCode(200)
  paymentWebhookSlot(@Param('provider') provider: string,
    @Param('environment') environment: string,
    @Req() req: Request & { rawBody?: Buffer }) {
    if (!(PAYMENT_PROVIDERS as readonly string[]).includes(provider)
        || !(PAYMENT_ENVIRONMENTS as readonly string[]).includes(environment)) {
      throw problems.notFound('Unknown payment gateway slot.');
    }
    return this.svc.paymentWebhook(req.rawBody, req.headers, { provider, environment });
  }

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
