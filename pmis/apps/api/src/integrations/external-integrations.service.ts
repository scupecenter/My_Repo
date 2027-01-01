import { Inject, Injectable } from '@nestjs/common';
import { createHash, createHmac, createPrivateKey, randomUUID, sign as cryptoSign, timingSafeEqual } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { RateLimiter } from '../auth/rate-limiter';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { runDbDoor } from '../platform/db-door';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';
import { checkWebhookUrl, requestPinnedHttpsBody, resolveWebhookUrl } from './outbound.service';
import { StorageService } from '../documents/storage.service';
import {
  buildOcspRequest, buildTimestampRequest, parseCrl, parseOcspResponse, parsePemCertificates,
  parsePemCertificatesChecked, parseTimestampResponse, runTrustEngineSelfTest,
  verifyCadesAttached, verifyCertificateChain, verifyPadesSignature,
} from '../engines/document-esign';

type Json = Record<string, unknown>;
const EXT_KINDS = ['scim', 'esign', 'erp', 'jira', 'release', 'teams'] as const;
export type ExtKind = (typeof EXT_KINDS)[number];

const reason = z.string().trim().min(3).max(1000);
const httpsUrl = z.string().trim().max(500).refine((v) => /^https:\/\/[^/\s]+/.test(v), 'An https URL.');
const configSchema = z.object({
  base_url: httpsUrl.optional(),
  provider: z.enum(['docusign', 'dropbox_sign', 'generic']).optional(),
  // E-sign provider auth (migration 12314): the DocuSign account ID / Dropbox Sign account ID, the
  // sign-in mode, and the OAuth fields (client id, token URL, scope, JWT user id, validation URL).
  esign_account_id: z.string().trim().min(1).max(200).optional(),
  esign_auth_mode: z.enum(['bearer', 'oauth_client_credentials', 'oauth_jwt']).optional(),
  esign_oauth_client_id: z.string().trim().min(1).max(200).optional(),
  esign_oauth_token_url: httpsUrl.optional(),
  esign_oauth_scope: z.string().trim().min(1).max(300).optional(),
  esign_oauth_user_id: z.string().trim().min(1).max(200).optional(),
  esign_userinfo_url: httpsUrl.optional(),
  // Envelope lifecycle (migration 12314): provider paths for the signed-copy download, the
  // provider-side void and reminders; {external_id} is substituted. Webhook timestamp tolerance.
  esign_download_path: z.string().trim().regex(/^\/[A-Za-z0-9/_{}-]{0,200}$/).optional(),
  esign_void_path: z.string().trim().regex(/^\/[A-Za-z0-9/_{}-]{0,200}$/).optional(),
  esign_reminder_path: z.string().trim().regex(/^\/[A-Za-z0-9/_{}-]{0,200}$/).optional(),
  esign_webhook_tolerance_seconds: z.number().int().min(30).max(3600).optional(),
  // Trust activation (quota 3): certificates / RFC 3161 TSA / PAdES / CAdES / OCSP / CRL.
  // The admin enters these in Settings; TSA/responder credentials ride the one sealed
  // secret envelope (tsa_username/tsa_password, ocsp_username/ocsp_password), never env.
  trust_ca_pem: z.string().trim().max(20000).optional(),
  trust_intermediate_pem: z.string().trim().max(20000).optional(),
  trust_require_chain: z.boolean().optional(),
  trust_tsa_url: httpsUrl.optional(),
  trust_tsa_policy_oid: z.string().trim().regex(/^[0-9]+(\.[0-9]+)+$/).max(100).optional(),
  trust_require_timestamp: z.boolean().optional(),
  trust_pades_enabled: z.boolean().optional(),
  trust_cades_enabled: z.boolean().optional(),
  trust_ocsp_url: httpsUrl.optional(),
  trust_require_ocsp: z.boolean().optional(),
  trust_crl_url: httpsUrl.optional(),
  trust_require_crl: z.boolean().optional(),
  project_key: z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,19}$/).optional(),
  system_name: z.string().trim().min(1).max(120).optional(),
  company_code: z.string().trim().min(1).max(60).optional(),
  issuer: z.string().trim().min(1).max(200).optional(),
  direction: z.enum(['two_way', 'inbound', 'outbound']).optional(),
  conflict_policy: z.enum(['manual', 'external_wins', 'local_wins']).optional(),
  sync_interval_minutes: z.number().int().min(5).max(1440).optional(),
  push_path: z.string().trim().regex(/^\/[A-Za-z0-9/_-]{0,200}$/).optional(),
  channel: z.string().trim().min(1).max(200).optional(),
  team_name: z.string().trim().min(1).max(200).optional(),
  notify_on: z.array(z.enum(['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published'])).max(20).optional(),
  message_format: z.enum(['card', 'text']).optional(),
}).strict();
const settingBody = z.object({
  enabled: z.boolean(),
  config: configSchema.default({}),
  secret: z.string().min(16).max(2000).optional(),
  clear_secret: z.boolean().default(false),
  reason,
}).strict();
const scimBody = z.object({
  externalId: z.string().trim().min(1).max(512).optional(),
  userName: z.string().trim().min(1).max(320),
  displayName: z.string().trim().max(200).optional(),
  active: z.boolean().default(true),
  emails: z.array(z.object({ value: z.string().trim().max(320), primary: z.boolean().optional() }).passthrough()).max(10).optional(),
}).passthrough();
const scimPatchBody = z.object({
  Operations: z.array(z.object({
    op: z.string().trim().max(20),
    path: z.string().trim().max(120).optional(),
    value: z.unknown().optional(),
  }).passthrough()).min(1).max(50),
}).passthrough();
const envelopeBody = z.object({
  subject: z.string().trim().min(1).max(300),
  document_ref: z.string().trim().min(1).max(1000),
  record_register: z.string().trim().regex(/^[a-z][a-z_]{1,30}$/).optional(),
  record_id: z.string().uuid().optional(),
  signers: z.array(z.object({
    name: z.string().trim().min(1).max(200),
    email: z.string().trim().email().max(320),
    role: z.string().trim().max(60).optional(),
    user_id: z.string().uuid().optional(),
  }).strict()).min(1).max(20),
  // Envelope lifecycle (migration 12314): routing/quorum/deadline/reminders, scope for the
  // per-party/project/document-type/role policy + adapter, approval level of the journey.
  routing_mode: z.enum(['sequential', 'parallel']).optional(),
  quorum: z.number().int().min(1).max(20).optional(),
  requirement: z.enum(['mandatory', 'optional', 'conditional']).optional(),
  assurance_level: z.number().int().min(0).max(3).optional(),
  expiry_days: z.number().int().min(1).max(365).optional(),
  reminder_interval_hours: z.number().int().min(1).max(720).optional(),
  max_reminders: z.number().int().min(0).max(20).optional(),
  party_ref: z.string().trim().min(1).max(200).optional(),
  project_ref: z.string().trim().min(1).max(200).optional(),
  document_type_code: z.string().trim().min(1).max(200).optional(),
  policy_role: z.string().trim().min(1).max(200).optional(),
  approval_level: z.string().trim().min(1).max(80).optional(),
  document_sha256: z.string().trim().regex(/^[0-9a-f]{64}$/i).optional(),
  source_file_id: z.string().uuid().optional(),
  // Steering-committee binding (#4050): one frozen decision version + fingerprints.
  // The database enforces all-or-none, document_sha256 = decision fingerprint, a
  // slot:/record:steering_decisions: reference and one live envelope per decision.
  steering_decision_id: z.string().uuid().optional(),
  steering_submission_id: z.string().uuid().optional(),
  steering_decision_sha256: z.string().trim().regex(/^[0-9a-f]{64}$/i).optional(),
  steering_evidence_pack_sha256: z.string().trim().regex(/^[0-9a-f]{64}$/i).optional(),
  reason,
}).strict();
const voidBody = z.object({
  second_approver_id: z.string().uuid().optional(),
  reason,
}).strict();
const supersedeBody = envelopeBody.partial().extend({ reason }).strict();
const adapterBody = z.object({
  scope_kind: z.enum(['global', 'party', 'project', 'document_type', 'role']).default('global'),
  scope_id: z.string().trim().max(200).optional(),
  provider: z.enum(['docusign', 'dropbox_sign', 'generic']),
  enabled: z.boolean().default(false),
  config: configSchema.default({}),
  secret: z.string().min(8).max(4000).optional(),
  clear_secret: z.boolean().default(false),
  reason,
}).strict();
const policyBody = z.object({
  scope_kind: z.enum(['global', 'party', 'project', 'document_type', 'role']).default('global'),
  scope_id: z.string().trim().max(200).optional(),
  enabled: z.boolean().optional(),
  requirement: z.enum(['mandatory', 'optional', 'conditional']).optional(),
  assurance_level: z.number().int().min(0).max(3).optional(),
  routing_mode: z.enum(['sequential', 'parallel']).optional(),
  quorum: z.number().int().min(1).max(20).optional(),
  expiry_days: z.number().int().min(1).max(365).optional(),
  reminder_interval_hours: z.number().int().min(1).max(720).optional(),
  max_reminders: z.number().int().min(0).max(20).optional(),
  void_requires_second: z.boolean().optional(),
  approval_level: z.string().trim().min(1).max(80).optional(),
  auto_send: z.boolean().optional(),
  escalate_after_reminders: z.number().int().min(0).max(20).optional(),
  auto_supersede_on_expiry: z.boolean().optional(),
  auto_resend_max: z.number().int().min(0).max(5).optional(),
  reason,
}).strict();
const testSendBody = z.object({ reason }).strict();
const linkBody = z.object({
  entity_type: z.enum(['task', 'record', 'site', 'contractor', 'invoice', 'document']),
  local_id: z.string().trim().min(1).max(200),
  external_id: z.string().trim().min(1).max(512),
  external_key: z.string().trim().max(200).optional(),
  direction: z.enum(['two_way', 'inbound', 'outbound']).default('two_way'),
  local_version: z.string().max(200).optional(),
  external_version: z.string().max(200).optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
  reason,
}).strict();
const pushBody = z.object({ payload: z.record(z.string(), z.unknown()).default({}), reason }).strict();
const releaseBody = z.object({
  name: z.string().trim().min(1).max(200),
  version_label: z.string().trim().min(1).max(80),
  status: z.enum(['planned', 'in_progress', 'released', 'archived']).default('planned'),
  target_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().max(2000).default(''),
  reason,
}).strict();
const releaseItemBody = z.object({
  item_type: z.enum(['task', 'record', 'site', 'manual']),
  item_ref: z.string().trim().min(1).max(300),
  title: z.string().max(300).default(''),
  status: z.enum(['included', 'done', 'deferred', 'removed']).default('included'),
  reason,
}).strict();
const NOTIFY_EVENTS = ['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published'] as const;
const notifyBody = z.object({
  event_type: z.enum(NOTIFY_EVENTS),
  entity_type: z.enum(['task', 'record', 'site', 'contractor', 'invoice', 'document']).optional(),
  local_id: z.string().trim().min(1).max(200).optional(),
  title: z.string().trim().min(1).max(300),
  text: z.string().trim().max(2000).default(''),
  reason,
}).strict();


const PUBLIC_LIMIT = 120;

/**
 * FT-27/FT-39/FT-34/FT-42/FT-43 (migration 4296): SCIM provisioning, e-signature through a configured
 * provider, two-way ERP and tracker sync, and release management. External integrations are OFF by default:
 * a System Admin enables each one in Settings with its config and secret (stored encrypted, never returned).
 * SCIM and the webhooks authenticate with that secret; outbound calls only go to the admin-configured https
 * Team chat (migration 9619): channel messages (MessageCard) and inbound channel events. The
 * stored secret is a JSON envelope {"webhook_url", "security_token?"}; the webhook URL is the
 * credential, so it never sits in config.
 * base URL after the same public-address check the outbound webhooks use.
 * E-sign provider auth + test-send (migration 12314): the provider fields (account id, sign-in mode, OAuth
 * client id / token URL / scope / JWT user id, validation URL) are config; the secret slot holds the API key
 * or bearer token as plain text, or a JSON envelope {"api_key", "oauth_client_secret?"} when an OAuth mode
 * needs a client secret (or RSA key) as well. Test-send validates the credentials without sending anything.
 */
@Injectable()
export class ExternalIntegrationsService {
  /**
   * One request to an admin-configured provider URL, connected only to the addresses that
   * passed the public-address check in the same attempt (Strix 2026-12-18): checkWebhookUrl
   * alone leaves a DNS-rebinding window because fetch resolves the name again at connect
   * time, and these requests carry provider secrets. Redirects are never followed.
   */
  private async pinnedFetch(url: string, init: { method?: string; headers?: Record<string, string>; body?: string | Buffer; signal?: unknown; redirect?: unknown } = {}):
    Promise<{ status: number; ok: boolean; headers: { get: (name: string) => string | null }; json: () => Promise<Json>; text: () => Promise<string>; arrayBuffer: () => Promise<ArrayBuffer> }> {
    const resolved = await resolveWebhookUrl(url);
    if ('error' in resolved) throw new Error(`provider URL refused: ${resolved.error}`);
    const res = await requestPinnedHttpsBody(resolved.target, {
      method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body,
      timeoutMs: 20_000, maxResponseBytes: 25 * 1024 * 1024,
    });
    const text = res.body.toString('utf8');
    return {
      status: res.status, ok: res.status >= 200 && res.status < 300,
      headers: { get: (name: string) => { const v = res.headers[name.toLowerCase()]; return Array.isArray(v) ? (v[0] ?? null) : (v ?? null); } },
      json: async () => JSON.parse(text) as Json,
      text: async () => text,
      arrayBuffer: async () => res.body.buffer.slice(res.body.byteOffset, res.body.byteOffset + res.body.byteLength) as ArrayBuffer,
    };
  }

  constructor(
    private readonly db: DbService,
    private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly storage: StorageService,
  ) {}

  private encKey(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw new ProblemException(500, 'internal_error', { detail: 'The integration secret key is not configured.' });
    return k;
  }

  private door(sql: Prisma.Sql): Promise<Json> {
    // Public endpoints run without a request transaction, so the door
    // runs in its own transaction there (see platform/db-door).
    return runDbDoor(this.db, 'ext_int', sql, {}, true);
  }

  /**
   * A public door the database opens only for its signed job (door rule: no person on these
   * endpoints, so the signed job name is the proof). The bearer token / webhook signature
   * check runs first in requireScim / requireWebhook.
   */
  private async doorJob(sql: Prisma.Sql, job: string): Promise<Json> {
    if (this.db.inRequestTx) {
      // These doors sit on public endpoints; a request transaction never reaches them.
      throw new ProblemException(500, 'internal_error', { detail: 'A public integration door was called inside a request transaction.' });
    }
    try {
      return await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext(job));
        const rows = await tx.$queryRaw<{ r: Json | null }[]>(sql);
        return rows[0]?.r ?? {};
      });
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      throw p;
    }
  }

  private kind(raw: string): ExtKind {
    if (!(EXT_KINDS as readonly string[]).includes(raw)) throw problems.notFound();
    return raw as ExtKind;
  }

  /**
   * The stored setting with the secret decrypted. `verify` is for the public SCIM and webhook checks (no person, no request transaction): they read it in a
   * transaction of their own with the signed job context ext_verify, which is the only proof ext_setting_for accepts without a signed-in person.
   * Signed-in callers use their request transaction and need the integration write right (checked in the database).
   */
  private async setting(kind: ExtKind, verify = false): Promise<{ enabled: boolean; config: Json; secret: string | null }> {
    const q = (tx: Prisma.TransactionClient) =>
      tx.$queryRaw<{ r: Json }[]>(Prisma.sql`SELECT ext_setting_for(${kind}::text) AS r`);
    let rows: { r: Json }[];
    try {
      rows = verify
        ? await this.db.client.$transaction(async (tx) => {
            await applyContext(tx, jobContext('ext_verify'));
            return q(tx);
          })
        : await q(this.db.tx);
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      throw p;
    }
    const r = rows[0]?.r ?? {};
    let secret: string | null = null;
    if (typeof r.secret_enc === 'string' && r.secret_enc) {
      try {
        secret = decryptSecret(this.encKey(), `ext:${kind}`, r.secret_enc).toString('utf8');
      } catch {
        throw new ProblemException(500, 'internal_error', { detail: 'The stored integration secret cannot be read.' });
      }
    }
    return { enabled: r.enabled === true, config: (r.config as Json) ?? {}, secret };
  }

  // ---- Settings (System Admin) ----
  async listSettings(): Promise<Json> {
    return this.door(Prisma.sql`SELECT ext_settings_json() AS r`);
  }

  /** Any trust service entered in Settings (explicit switch or entered data). */
  private trustConfigured(config: Json): boolean {
    return config.trust_pades_enabled === true || config.trust_cades_enabled === true
      || ['trust_ca_pem', 'trust_intermediate_pem', 'trust_tsa_url', 'trust_ocsp_url', 'trust_crl_url']
        .some((k) => typeof config[k] === 'string' && (config[k] as string).trim().length > 0)
      || ['trust_require_chain', 'trust_require_timestamp', 'trust_require_ocsp', 'trust_require_crl']
        .some((k) => config[k] === true);
  }

  /**
   * Trust activation gate: a PEM bundle that cannot be read is refused on every
   * save (never silently skipped), and enabling with a require_* switch needs
   * the data that switch enforces, so activation cannot pass and fail later.
   */
  private validateTrustConfig(config: Json, enabled: boolean): void {
    const need = (path: string, message: string) =>
      problems.validation([{ path, code: 'invalid', message }]);
    for (const field of ['trust_ca_pem', 'trust_intermediate_pem'] as const) {
      const pem = config[field];
      if (typeof pem === 'string' && pem.trim().length > 0) {
        const checked = parsePemCertificatesChecked(pem);
        if (checked.invalidBlocks > 0 || checked.strayText || checked.certificates.length === 0) {
          throw need(`/config/${field}`,
            'This certificate bundle cannot be read. Paste complete PEM certificate blocks only.');
        }
      }
    }
    if (!enabled) return;
    const has = (k: string) => typeof config[k] === 'string' && (config[k] as string).trim().length > 0;
    if (config.trust_require_chain === true && !has('trust_ca_pem')) {
      throw need('/config/trust_ca_pem', 'A CA certificate bundle is required when chain verification is required.');
    }
    if (config.trust_require_timestamp === true && !has('trust_tsa_url')) {
      throw need('/config/trust_tsa_url', 'A TSA URL is required when a timestamp is required.');
    }
    if (config.trust_require_ocsp === true && !has('trust_ocsp_url')) {
      throw need('/config/trust_ocsp_url', 'An OCSP responder URL is required when OCSP is required.');
    }
    if (config.trust_require_crl === true && !has('trust_crl_url')) {
      throw need('/config/trust_crl_url', 'A CRL URL is required when CRL checking is required.');
    }
    if ((config.trust_require_ocsp === true || config.trust_require_crl === true) && !has('trust_ca_pem')) {
      throw need('/config/trust_ca_pem', 'A CA certificate bundle is required for OCSP/CRL revocation checking.');
    }
    if (config.trust_require_timestamp === true && !has('trust_ca_pem')) {
      throw need('/config/trust_ca_pem',
        'A CA certificate bundle is required when a timestamp is required, so the TSA signer chains to an entered anchor.');
    }
    if (config.trust_require_timestamp === true
        && config.trust_pades_enabled === false && config.trust_cades_enabled === false) {
      throw need('/config/trust_pades_enabled',
        'A required timestamp is enforced on the landed signature, so PAdES or CAdES verification must stay on.');
    }
  }

  async saveSetting(rawKind: string, raw: unknown): Promise<Json> {
    const kind = this.kind(rawKind);
    const b = parse(settingBody, raw);
    if (kind === 'esign') this.validateTrustConfig(b.config as Json, b.enabled);
    // E-sign may be enabled trust-only (PAdES/CAdES/chain/TSA/OCSP/CRL entered in
    // Settings, no provider): sending still needs a provider base URL + secret.
    if (b.enabled && ((kind === 'erp' || kind === 'jira') && !b.config.base_url
        || kind === 'esign' && !b.config.base_url && !this.trustConfigured(b.config as Json))) {
      throw problems.validation([{ path: '/config/base_url', code: 'invalid', message: 'A base URL is required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'jira' && !b.config.project_key) {
      throw problems.validation([{ path: '/config/project_key', code: 'invalid', message: 'A project key is required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'teams' && !b.config.channel) {
      throw problems.validation([{ path: '/config/channel', code: 'invalid', message: 'A channel is required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'esign' && b.config.base_url) {
      // Provider-specific auth (migration 12314): an OAuth mode needs the fields that mode needs, and
      // the JWT mode is DocuSign-only (Dropbox Sign has no JWT grant).
      const provider = b.config.provider ?? 'generic';
      const mode = b.config.esign_auth_mode ?? 'bearer';
      const need = (path: string, message: string) => problems.validation([{ path, code: 'invalid', message }]);
      if (mode === 'oauth_client_credentials' || mode === 'oauth_jwt') {
        if (!b.config.esign_oauth_client_id) throw need('/config/esign_oauth_client_id', 'An OAuth client ID is required for this sign-in mode.');
        if (!b.config.esign_oauth_token_url) throw need('/config/esign_oauth_token_url', 'An OAuth token URL is required for this sign-in mode.');
      }
      if (mode === 'oauth_jwt') {
        if (provider !== 'docusign') throw need('/config/esign_auth_mode', 'The JWT sign-in mode is only available for DocuSign.');
        if (!b.config.esign_oauth_user_id) throw need('/config/esign_oauth_user_id', 'A DocuSign user ID is required for the JWT sign-in mode.');
      }
      if (provider === 'docusign' && mode !== 'bearer' && !b.config.esign_account_id) {
        throw need('/config/esign_account_id', 'An account ID is required for this provider and sign-in mode.');
      }
    }
    if (b.enabled && kind === 'esign' && b.config.base_url && !b.secret) {
      // A provider link without its sealed secret can never send or test green:
      // enabling it would claim activation the admin has not actually entered.
      const stored = b.clear_secret ? null
        : ((await this.listSettings()).items as Json[] | undefined)?.find((i) => i.kind === kind);
      if (!stored || stored.has_secret !== true) {
        throw problems.validation([{ path: '/secret', code: 'invalid',
          message: 'A provider secret is required to enable e-sign with a provider base URL.' }]);
      }
    }
    const enc = b.secret ? encryptSecret(this.encKey(), `ext:${kind}`, Buffer.from(b.secret, 'utf8')) : null;
    return this.door(Prisma.sql`SELECT ext_setting_save(${kind}::text, ${b.enabled}::boolean,
      ${JSON.stringify(b.config)}::jsonb, ${enc}::text, ${b.clear_secret}::boolean, ${b.reason}::text) AS r`);
  }

  /**
   * Full delete of one integration setting/link (reason, audited): the config
   * and the sealed secret are wiped and the integration is off, read back to
   * prove nothing resurrects. For e-sign every per-scope adapter config/secret
   * is wiped too, so no adapter override can bring the link back. Envelope and
   * test history stay as audit evidence; policies (governance, no link data)
   * are untouched.
   */
  async deleteSetting(rawKind: string, raw: unknown): Promise<Json> {
    const kind = this.kind(rawKind);
    const b = parse(testSendBody, raw);
    await this.door(Prisma.sql`SELECT ext_setting_save(${kind}::text, ${false}::boolean,
      ${JSON.stringify({})}::jsonb, ${null}::text, ${true}::boolean, ${b.reason}::text) AS r`);
    let adaptersCleared = 0;
    if (kind === 'esign') {
      const adapters = await this.listEsignAdapters();
      for (const item of ((adapters.items as Json[]) ?? [])) {
        await this.door(Prisma.sql`SELECT esign_adapter_save(${JSON.stringify({
          scope_kind: item.scope_kind, scope_id: item.scope_id ?? '',
          provider: item.provider, enabled: false, config: {},
        })}::jsonb, ${null}::text, ${true}::boolean, ${b.reason}::text) AS r`);
        adaptersCleared++;
      }
    }
    const list = await this.listSettings();
    const item = ((list.items as Json[]) ?? []).find((i) => i.kind === kind);
    const config = (item?.config as Json) ?? {};
    if (!item || item.enabled !== false || item.has_secret !== false
        || Object.keys(config).length !== 0) {
      throw new ProblemException(500, 'internal_error', {
        detail: 'The integration setting could not be deleted completely.',
      });
    }
    if (kind === 'esign') {
      const adapters = await this.listEsignAdapters();
      const left = ((adapters.items as Json[]) ?? []).filter((a) =>
        a.enabled !== false || a.has_secret !== false
        || Object.keys((a.config as Json) ?? {}).length !== 0);
      if (left.length > 0) {
        throw new ProblemException(500, 'internal_error', {
          detail: 'An e-sign adapter could not be deleted completely.',
        });
      }
    }
    return {
      kind, deleted: true, enabled: false, config: {}, has_secret: false,
      adapters_cleared: adaptersCleared,
    };
  }

  // ---- SCIM (FT-27): bearer token is the configured secret ----
  private async requireScim(authHeader: string | undefined, ip: string | null): Promise<void> {
    const wait = await this.limiter.hit(`scim:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const s = await this.setting('scim', true);
    const given = /^Bearer (\S+)$/.exec(authHeader ?? '')?.[1] ?? '';
    const ok = s.enabled && s.secret !== null && given.length === s.secret.length
      && timingSafeEqual(Buffer.from(given), Buffer.from(s.secret));
    if (!ok) throw problems.unauthenticated('SCIM is off or the bearer token does not match.');
  }

  private scimResource(r: Json): Json {
    return {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      id: r.id, externalId: r.external_id, userName: r.user_name, displayName: r.display_name,
      active: r.active, emails: [{ value: r.email, primary: true }],
      meta: { resourceType: 'User', created: r.created_at, lastModified: r.updated_at },
    };
  }

  async scimUpsert(auth: string | undefined, ip: string | null, raw: unknown): Promise<Json> {
    await this.requireScim(auth, ip);
    const b = parse(scimBody, raw);
    const email = (b.emails?.find((e) => e.primary)?.value ?? b.emails?.[0]?.value ?? b.userName).trim().toLowerCase();
    const payload = {
      external_id: b.externalId ?? b.userName, user_name: b.userName, email,
      display_name: b.displayName ?? '', active: b.active, attrs: {},
    };
    const r = await this.doorJob(Prisma.sql`SELECT scim_upsert(${JSON.stringify(payload)}::jsonb) AS r`, 'scim_inbound');
    return this.scimResource(r);
  }

  async scimGet(auth: string | undefined, ip: string | null, id: string): Promise<Json> {
    await this.requireScim(auth, ip);
    return this.scimResource(await this.doorJob(Prisma.sql`SELECT scim_get(${id}::text) AS r`, 'scim_inbound'));
  }

  async scimList(auth: string | undefined, ip: string | null, filter: string | undefined): Promise<Json> {
    await this.requireScim(auth, ip);
    const email = /userName eq "([^"]+)"/.exec(filter ?? '')?.[1] ?? null;
    const r = await this.doorJob(Prisma.sql`SELECT scim_list(${email}::text) AS r`, 'scim_inbound');
    const items = ((r.items as Json[]) ?? []).map((i) => this.scimResource(i));
    return {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'],
      totalResults: items.length, startIndex: 1, itemsPerPage: items.length, Resources: items,
    };
  }

  /** SCIM PATCH (the deprovision/reactivate form Entra ID sends): replace/add of active, displayName, userName, emails. */
  async scimPatch(auth: string | undefined, ip: string | null, id: string, raw: unknown): Promise<Json> {
    await this.requireScim(auth, ip);
    const b = parse(scimPatchBody, raw);
    const cur = await this.doorJob(Prisma.sql`SELECT scim_get(${id}::text) AS r`, 'scim_inbound');
    const next: Json = {
      external_id: cur.external_id, user_name: cur.user_name, email: cur.email,
      display_name: cur.display_name, active: cur.active, attrs: {},
    };
    const apply = (path: string, value: unknown): void => {
      const p = path.toLowerCase();
      if (p === 'active') next.active = value === true || value === 'true';
      else if (p === 'displayname' && typeof value === 'string') next.display_name = value;
      else if (p === 'username' && typeof value === 'string' && value.trim()) next.user_name = value.trim();
      else if (p.startsWith('emails') && Array.isArray(value)) {
        const first = value.find((e) => e && typeof e === 'object' && typeof (e as Json).value === 'string') as Json | undefined;
        if (first) next.email = String(first.value).trim().toLowerCase();
      }
    };
    for (const operation of b.Operations) {
      if (!['replace', 'add'].includes(operation.op.toLowerCase())) continue;
      if (operation.path) apply(operation.path, operation.value);
      else if (operation.value && typeof operation.value === 'object') {
        for (const [k, v] of Object.entries(operation.value as Json)) apply(k, v);
      }
    }
    const r = await this.doorJob(Prisma.sql`SELECT scim_upsert(${JSON.stringify(next)}::jsonb) AS r`, 'scim_inbound');
    return this.scimResource(r);
  }

  async scimDeactivate(auth: string | undefined, ip: string | null, id: string): Promise<Json> {
    await this.requireScim(auth, ip);
    return this.scimResource(await this.doorJob(Prisma.sql`SELECT scim_deactivate(${id}::text) AS r`, 'scim_inbound'));
  }

  async scimGroups(auth: string | undefined, ip: string | null): Promise<Json> {
    await this.requireScim(auth, ip);
    const r = await this.doorJob(Prisma.sql`SELECT scim_groups_json() AS r`, 'scim_inbound');
    const items = ((r.items as Json[]) ?? []).map((g) => ({
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'],
      id: g.id, displayName: g.display_name,
      members: ((g.members as string[]) ?? []).map((m) => ({ value: m })),
    }));
    return {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'],
      totalResults: items.length, startIndex: 1, itemsPerPage: items.length, Resources: items,
    };
  }

  // ---- E-signature (FT-39) ----
  async createEnvelope(raw: unknown): Promise<Json> {
    const b = parse(envelopeBody, raw);
    const s = await this.setting('esign');
    const payload = { ...b, provider: (s.config.provider as string) ?? 'generic' };
    const env = await this.door(Prisma.sql`SELECT esign_create(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
    // Full automation: policy auto_send raises and sends in one step; no manual send click.
    const snapshot = (env.policy_snapshot as Json) ?? {};
    if (snapshot.auto_send === true && typeof env.id === 'string' && env.status === 'draft') {
      return this.sendEnvelope(env.id);
    }
    return env;
  }

  async listEnvelopes(): Promise<Json> {
    return this.door(Prisma.sql`SELECT esign_list() AS r`);
  }

  async getEnvelope(id: string): Promise<Json> {
    parse(z.string().uuid(), id);
    return this.door(Prisma.sql`SELECT esign_get(${id}::uuid) AS r`);
  }

  /**
   * The e-sign secret is the provider API key / bearer token as plain text, or a JSON envelope
   * {"api_key": "...", "oauth_client_secret": "..."} when an OAuth mode needs a client secret as well
   * (the RSA private key for the JWT grant). Same envelope idea as Team chat (migration 9619).
   * The envelope is never returned or logged.
   */
  private esignSecrets(raw: string | null): { apiKey: string | null; oauthClientSecret: string | null; webhookSecret: string | null; tsaUsername: string | null; tsaPassword: string | null; ocspUsername: string | null; ocspPassword: string | null } {
    if (!raw) return { apiKey: null, oauthClientSecret: null, webhookSecret: null, tsaUsername: null, tsaPassword: null, ocspUsername: null, ocspPassword: null };
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const env = parsed as Json;
        return {
          apiKey: typeof env.api_key === 'string' ? env.api_key : null,
          oauthClientSecret: typeof env.oauth_client_secret === 'string' ? env.oauth_client_secret : null,
          webhookSecret: typeof env.webhook_secret === 'string' && env.webhook_secret ? env.webhook_secret : null,
          tsaUsername: typeof env.tsa_username === 'string' ? env.tsa_username : null,
          tsaPassword: typeof env.tsa_password === 'string' ? env.tsa_password : null,
          ocspUsername: typeof env.ocsp_username === 'string' ? env.ocsp_username : null,
          ocspPassword: typeof env.ocsp_password === 'string' ? env.ocsp_password : null,
        };
      }
    } catch { /* Not JSON: the whole secret is the API key. */ }
    return { apiKey: raw, oauthClientSecret: null, webhookSecret: null, tsaUsername: null, tsaPassword: null, ocspUsername: null, ocspPassword: null };
  }

  /**
   * Provider-specific auth for e-sign (migration 12314). Bearer mode keeps the current behaviour for
   * generic providers (Authorization: Bearer); Dropbox Sign takes HTTP Basic with the API key as the
   * username; DocuSign takes the bearer access token. The OAuth modes exchange the configured
   * credentials for an access token first (client-credentials grant, or the DocuSign JWT grant: an
   * RS256 JWT, iss = client id, sub = configured user id, aud = token-URL origin) and then use it as
   * a bearer token. Returns the header value, or an error string the caller records without ever
   * exposing the secret or the token.
   */
  private async resolveEsignAuth(config: Json, secrets: { apiKey: string | null; oauthClientSecret: string | null }):
      Promise<{ header: string | null; error: string | null }> {
    const provider = (config.provider as string) ?? 'generic';
    const mode = (config.esign_auth_mode as string) ?? 'bearer';
    if (mode === 'bearer') {
      if (!secrets.apiKey) return { header: null, error: 'integration is not fully configured' };
      if (provider === 'dropbox_sign') {
        return { header: `Basic ${Buffer.from(`${secrets.apiKey}:`, 'utf8').toString('base64')}`, error: null };
      }
      return { header: `Bearer ${secrets.apiKey}`, error: null };
    }
    const clientId = config.esign_oauth_client_id as string | undefined;
    const tokenUrl = config.esign_oauth_token_url as string | undefined;
    const clientSecret = secrets.oauthClientSecret ?? secrets.apiKey;
    if (!clientId || !tokenUrl || !clientSecret) return { header: null, error: 'integration is not fully configured' };
    let params: URLSearchParams;
    if (mode === 'oauth_jwt') {
      // DocuSign JWT grant: the assertion is signed before any network call, so a bad key is reported
      // even when the token URL itself is unreachable.
      const userId = config.esign_oauth_user_id as string | undefined;
      if (!userId) return { header: null, error: 'integration is not fully configured' };
      let aud: string;
      try {
        aud = new URL(tokenUrl).origin;
      } catch {
        return { header: null, error: 'provider token URL cannot be read' };
      }
      const now = Math.floor(Date.now() / 1000);
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' }), 'utf8').toString('base64url');
      const payload = Buffer.from(JSON.stringify({
        iss: clientId, sub: userId, aud, iat: now, exp: now + 3600,
        scope: (config.esign_oauth_scope as string) ?? 'signature impersonation',
      }), 'utf8').toString('base64url');
      const signingInput = `${header}.${payload}`;
      let signature: string;
      try {
        // RS256 JWT assertion signing (not password hashing): sign with the provider private key.
        signature = cryptoSign('sha256', Buffer.from(signingInput, 'utf8'), createPrivateKey(clientSecret)).toString('base64url');
      } catch {
        return { header: null, error: 'provider signing key cannot be read' };
      }
      params = new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${signingInput}.${signature}`,
      });
    } else {
      params = new URLSearchParams({
        grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret,
        ...(typeof config.esign_oauth_scope === 'string' ? { scope: config.esign_oauth_scope } : {}),
      });
    }
    const bad = await checkWebhookUrl(tokenUrl);
    if (bad) return { header: null, error: `provider URL refused: ${bad}` };
    try {
      const res = await this.pinnedFetch(tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
      const body = (await res.json().catch((err) => { console.warn('external-integrations.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return {}; })) as Json;
      if (!res.ok) return { header: null, error: `provider answered ${res.status}` };
      const token = body.access_token;
      if (typeof token !== 'string' || !token) return { header: null, error: 'provider returned no access token' };
      return { header: `Bearer ${token}`, error: null };
    } catch {
      return { header: null, error: 'provider request failed' };
    }
  }

  /**
   * The config + secret an envelope must use (migration 12314): its scope adapter when one was
   * resolved at creation (adapter config over the global setting, adapter secret when stored),
   * otherwise the global esign setting. `job` reads through the signed job door for callbacks.
   */
  private async esignAdapterConfig(envelopeId: string, job?: string):
      Promise<{ config: Json; secret: string | null; adapterEnabled: boolean | null }> {
    const s = await this.setting('esign', job !== undefined);
    const q = Prisma.sql`SELECT esign_adapter_for(${envelopeId}::uuid) AS r`;
    const a = job ? await this.doorJob(q, job) : await this.door(q);
    let secret = s.secret;
    if (typeof a.secret_enc === 'string' && a.secret_enc) {
      try {
        secret = decryptSecret(this.encKey(), 'ext:esign:adapter', a.secret_enc).toString('utf8');
      } catch {
        throw new ProblemException(500, 'internal_error', { detail: 'The stored adapter secret cannot be read.' });
      }
    }
    return {
      config: { ...s.config, ...((a.config as Json) ?? {}) },
      secret,
      adapterEnabled: typeof a.adapter_enabled === 'boolean' ? a.adapter_enabled : null,
    };
  }

  private esignPath(template: string, externalId: string): string {
    return template.replace('{external_id}', encodeURIComponent(externalId));
  }

  /** One authenticated provider call for void/reminder/download; returns an error class, never a secret. */
  private async esignProviderCall(config: Json, secret: string | null, method: string,
      path: string, body?: Json): Promise<{ ok: boolean; error: string | null; bytes?: Buffer; contentType?: string }> {
    if (typeof config.base_url !== 'string') return { ok: false, error: 'integration is not fully configured' };
    const url = `${config.base_url.replace(/\/$/, '')}${path}`;
    const bad = await checkWebhookUrl(url);
    if (bad) return { ok: false, error: `provider URL refused: ${bad}` };
    const auth = await this.resolveEsignAuth(config, this.esignSecrets(secret));
    if (auth.error || !auth.header) return { ok: false, error: auth.error ?? 'integration is not fully configured' };
    try {
      const res = await this.pinnedFetch(url, {
        method,
        headers: { Authorization: auth.header, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(15_000),
        redirect: 'error',
      });
      if (!res.ok) return { ok: false, error: `provider answered ${res.status}` };
      if (method === 'GET') {
        const bytes = Buffer.from(await res.arrayBuffer());
        if (bytes.length === 0 || bytes.length > 25 * 1024 * 1024) {
          return { ok: false, error: 'signed document size is not acceptable' };
        }
        return { ok: true, error: null, bytes, contentType: res.headers.get('content-type') ?? 'application/pdf' };
      }
      return { ok: true, error: null };
    } catch {
      return { ok: false, error: 'provider request failed' };
    }
  }

  /** Sends a draft envelope through the configured provider; a provider failure keeps it a draft with the error. */
  async sendEnvelope(id: string): Promise<Json> {
    parse(z.string().uuid(), id);
    const env = await this.getEnvelope(id);
    if (env.status !== 'draft' || (typeof env.external_id === 'string' && env.external_id)) {
      throw new ProblemException(409, 'conflict', {
        detail: 'This envelope was already sent to the provider; a second send is refused.',
      });
    }
    const s = await this.setting('esign');
    const adapter = await this.esignAdapterConfig(id);
    if (!s.enabled || adapter.adapterEnabled === false || !adapter.secret
        || typeof adapter.config.base_url !== 'string') {
      throw new ProblemException(403, 'action_forbidden', { detail: 'E-signature is off for this scope. A System Admin enables it in Settings first.' });
    }
    const { externalId, error } = await this.esignPush(id, env, adapter);
    return this.door(Prisma.sql`SELECT esign_mark_sent(${id}::uuid, ${externalId}::text, ${error}::text) AS r`);
  }


  /**
   * The one provider push behind both sends (signed-in person and sweep job): same URL
   * refusal, same provider auth, same envelope payload, same error classes. The caller
   * records the outcome through its own door (person or signed job).
   */
  private async esignPush(id: string, env: Json,
      adapter: { config: Json; secret: string | null }): Promise<{ externalId: string | null; error: string | null }> {
    const url = `${(adapter.config.base_url as string).replace(/\/$/, '')}${(adapter.config.push_path as string) ?? '/envelopes'}`;
    const bad = await checkWebhookUrl(url);
    if (bad) return { externalId: null, error: `provider URL refused: ${bad}` };
    const auth = await this.resolveEsignAuth(adapter.config, this.esignSecrets(adapter.secret));
    if (auth.error || !auth.header) {
      return { externalId: null, error: auth.error ?? 'integration is not fully configured' };
    }
    try {
      const res = await this.pinnedFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: auth.header, 'Idempotency-Key': id },
        body: JSON.stringify({
          envelope_id: id, idempotency_key: id,
          provider: env.provider ?? (adapter.config.provider as string) ?? 'generic',
          account_id: (adapter.config.esign_account_id as string) ?? null,
          subject: env.subject, document_ref: env.document_ref, signers: env.signers,
          routing_mode: env.routing_mode, quorum: env.quorum,
          requirement: env.requirement, assurance_level: env.assurance_level,
          approval_level: env.approval_level, document_sha256: env.document_sha256,
          record_register: env.record_register, record_id: env.record_id,
          steering_decision_id: env.steering_decision_id ?? null,
          steering_submission_id: env.steering_submission_id ?? null,
          steering_decision_sha256: env.steering_decision_sha256 ?? null,
          steering_evidence_pack_sha256: env.steering_evidence_pack_sha256 ?? null,
        }),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
      const body = (await res.json().catch((err) => { console.warn('external-integrations.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return {}; })) as Json;
      if (!res.ok) return { externalId: null, error: `provider answered ${res.status}` };
      const externalId = typeof body.id === 'string' ? body.id
        : typeof body.envelope_id === 'string' ? body.envelope_id : null;
      return { externalId, error: externalId ? null : 'provider returned no envelope id' };
    } catch {
      return { externalId: null, error: 'provider request failed' };
    }
  }

  /** The endpoint test-send validates against: the admin-configured URL, or the provider default. */
  private esignValidationUrl(config: Json): string | null {
    if (typeof config.esign_userinfo_url === 'string' && config.esign_userinfo_url) return config.esign_userinfo_url;
    const provider = (config.provider as string) ?? 'generic';
    if (provider === 'dropbox_sign') return 'https://api.hellosign.com/v3/account';
    if (provider === 'docusign') {
      const tokenUrl = config.esign_oauth_token_url as string | undefined;
      if (typeof tokenUrl === 'string' && tokenUrl) {
        try {
          return `${new URL(tokenUrl).origin}/oauth/userinfo`;
        } catch {
          return null;
        }
      }
      return null;
    }
    return null;
  }

  private hostOf(url: string): string {
    try {
      return new URL(url).host;
    } catch {
      return '';
    }
  }

  /** The provider account id when the provider answer carries one (evidence next to the configured id). */
  private providerAccountId(provider: string, body: Json): string | null {
    if (provider === 'docusign') {
      const accounts = body.accounts;
      if (Array.isArray(accounts) && accounts[0] && typeof accounts[0] === 'object') {
        const id = (accounts[0] as Json).account_id;
        return typeof id === 'string' ? id : null;
      }
      return null;
    }
    if (provider === 'dropbox_sign') {
      const account = body.account;
      if (account && typeof account === 'object') {
        const id = (account as Json).account_id;
        return typeof id === 'string' ? id : null;
      }
      return null;
    }
    return null;
  }

  /**
   * Test-send (migration 12314): validates the configured provider credentials WITHOUT sending an
   * envelope. It resolves the provider auth exactly as sendEnvelope does, then calls the provider's
   * account/userinfo endpoint with a GET and records the run in esign_test_runs (provider, sign-in
   * mode, account id, endpoint host, result). No envelope is created, no document is sent, and no
   * secret or token is ever returned or logged.
   */

  /**
   * Trust activation test (quota 3): every configured trust service is probed
   * server-side with the entered data and the sealed credentials — CA bundle
   * parses and is in date, the RFC 3161 TSA timestamps a probe hash and the
   * token imprint binds, OCSP answers for the CA certificate, the CRL fetches
   * and its signature verifies against the CA. A required service that fails
   * fails the whole test (fail closed); an unconfigured optional service is
   * reported as off, never silently assumed.
   */
  private async trustActivationTest(config: Json, secret: string | null): Promise<{ ok: boolean; checks: Json[] }> {
    const checks: Json[] = [];
    const secrets = this.esignSecrets(secret);
    const caChecked = typeof config.trust_ca_pem === 'string' && config.trust_ca_pem.trim()
      ? parsePemCertificatesChecked(config.trust_ca_pem) : null;
    const intChecked = typeof config.trust_intermediate_pem === 'string' && config.trust_intermediate_pem.trim()
      ? parsePemCertificatesChecked(config.trust_intermediate_pem) : null;
    const roots = caChecked?.certificates ?? [];
    const intermediates = intChecked?.certificates ?? [];
    const pemBroken = [caChecked, intChecked].some((c) =>
      c !== null && (c.invalidBlocks > 0 || c.strayText || c.certificates.length === 0));
    const requireChain = config.trust_require_chain === true;
    if (pemBroken) {
      checks.push({ service: 'certificates', ok: false, detail: 'a configured certificate bundle cannot be read; paste complete PEM certificate blocks only' });
    } else if (roots.length > 0) {
      const expired = [...roots, ...intermediates].filter((c) => new Date(c.validTo) <= new Date());
      checks.push({ service: 'certificates', ok: expired.length === 0, detail: expired.length ? 'a configured CA certificate is expired' : `${roots.length} anchor(s), ${intermediates.length} intermediate(s) parsed`, anchors: roots.map((c) => c.subject) });
    } else if (requireChain) checks.push({ service: 'certificates', ok: false, detail: 'chain verification is required but no CA bundle is entered' });
    else checks.push({ service: 'certificates', ok: true, detail: 'off (no CA bundle entered)' });
    // Real cryptographic self-test (positive + tampered-negative), never a fixed ok.
    const selfTest = runTrustEngineSelfTest();
    checks.push(config.trust_pades_enabled === false
      ? { service: 'pades', ok: true, detail: 'off in settings' }
      : { service: 'pades', ok: selfTest.pades.ok, detail: selfTest.pades.detail });
    checks.push(config.trust_cades_enabled === false
      ? { service: 'cades', ok: true, detail: 'off in settings' }
      : { service: 'cades', ok: selfTest.cades.ok, detail: selfTest.cades.detail });
    const basic = (u: string | null, pw: string | null): Record<string, string> => (u && pw ? { Authorization: `Basic ${Buffer.from(`${u}:${pw}`, 'utf8').toString('base64')}` } : {});
    if (typeof config.trust_tsa_url === 'string') {
      const probe = createHash('sha256').update(`trust-tsa-test:${new Date().toISOString()}`).digest();
      const bad = await checkWebhookUrl(config.trust_tsa_url);
      if (bad) checks.push({ service: 'rfc3161_tsa', ok: false, detail: `TSA URL refused: ${bad}` });
      else {
        try {
          const res = await this.pinnedFetch(config.trust_tsa_url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/timestamp-query', ...basic(secrets.tsaUsername, secrets.tsaPassword) },
            body: buildTimestampRequest(probe, BigInt(Date.now()), typeof config.trust_tsa_policy_oid === 'string' ? config.trust_tsa_policy_oid : undefined),
            signal: AbortSignal.timeout(15_000), redirect: 'error',
          });
          if (!res.ok) checks.push({ service: 'rfc3161_tsa', ok: false, detail: `TSA answered ${res.status}` });
          else {
            const verdict = parseTimestampResponse(Buffer.from(await res.arrayBuffer()), probe, { roots, intermediates });
            checks.push({ service: 'rfc3161_tsa', ok: verdict.verified, detail: verdict.detail, gen_time: verdict.gen_time ?? null, policy: verdict.policy ?? null });
          }
        } catch { checks.push({ service: 'rfc3161_tsa', ok: false, detail: 'TSA request failed' }); }
      }
    } else if (config.trust_require_timestamp === true) checks.push({ service: 'rfc3161_tsa', ok: false, detail: 'timestamp is required but no TSA URL is entered' });
    else checks.push({ service: 'rfc3161_tsa', ok: true, detail: 'off (no TSA URL entered)' });
    if (typeof config.trust_ocsp_url === 'string') {
      if (roots.length === 0) checks.push({ service: 'ocsp', ok: false, detail: 'OCSP needs the CA bundle to build the request' });
      else {
        const bad = await checkWebhookUrl(config.trust_ocsp_url);
        if (bad) checks.push({ service: 'ocsp', ok: false, detail: `OCSP URL refused: ${bad}` });
        else {
          try {
            const res = await this.pinnedFetch(config.trust_ocsp_url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/ocsp-request', ...basic(secrets.ocspUsername, secrets.ocspPassword) },
              body: buildOcspRequest(roots[0]!, roots[0]!),
              signal: AbortSignal.timeout(15_000), redirect: 'error',
            });
            if (!res.ok) checks.push({ service: 'ocsp', ok: false, detail: `OCSP responder answered ${res.status}` });
            else {
              const verdict = parseOcspResponse(Buffer.from(await res.arrayBuffer()),
                { leaf: roots[0]!, issuer: roots[0]! });
              checks.push({ service: 'ocsp', ok: verdict.ok, detail: verdict.detail });
            }
          } catch { checks.push({ service: 'ocsp', ok: false, detail: 'OCSP request failed' }); }
        }
      }
    } else if (config.trust_require_ocsp === true) checks.push({ service: 'ocsp', ok: false, detail: 'OCSP is required but no responder URL is entered' });
    else checks.push({ service: 'ocsp', ok: true, detail: 'off (no responder URL entered)' });
    if (typeof config.trust_crl_url === 'string') {
      if (roots.length === 0) checks.push({ service: 'crl', ok: false, detail: 'CRL verification needs the CA bundle' });
      else {
        const bad = await checkWebhookUrl(config.trust_crl_url);
        if (bad) checks.push({ service: 'crl', ok: false, detail: `CRL URL refused: ${bad}` });
        else {
          try {
            const res = await this.pinnedFetch(config.trust_crl_url, { method: 'GET', signal: AbortSignal.timeout(15_000), redirect: 'error' });
            if (!res.ok) checks.push({ service: 'crl', ok: false, detail: `CRL endpoint answered ${res.status}` });
            else {
              const verdict = parseCrl(Buffer.from(await res.arrayBuffer()), roots[0]!);
              checks.push({ service: 'crl', ok: verdict.ok, detail: verdict.detail, revoked: verdict.revoked_serials.length, next_update: verdict.next_update ?? null });
            }
          } catch { checks.push({ service: 'crl', ok: false, detail: 'CRL request failed' }); }
        }
      }
    } else if (config.trust_require_crl === true) checks.push({ service: 'crl', ok: false, detail: 'CRL is required but no CRL URL is entered' });
    else checks.push({ service: 'crl', ok: true, detail: 'off (no CRL URL entered)' });
    return { ok: checks.every((c) => c.ok === true), checks };
  }

  /**
   * Connection test before AND after activation: the entered provider and
   * trust data are probed exactly as stored, on or off, and the run is
   * recorded either way. The trust services are tested independently of the
   * provider (a provider failure or a trust-only setup still gets every trust
   * check), and nothing is sent. The setting read is write-gated in the
   * database, so a viewer is refused before any probe runs.
   */
  async testEsign(raw: unknown): Promise<Json> {
    const b = parse(testSendBody, raw);
    const s = await this.setting('esign');
    const provider = (s.config.provider as string) ?? 'generic';
    const mode = (s.config.esign_auth_mode as string) ?? 'bearer';
    const accountId = (s.config.esign_account_id as string) ?? null;
    const trust = await this.trustActivationTest(s.config, s.secret);
    const providerConfigured = typeof s.config.base_url === 'string' && !!s.secret;
    const url = this.esignValidationUrl(s.config);
    const trustHost = ['trust_tsa_url', 'trust_ocsp_url', 'trust_crl_url']
      .map((k) => s.config[k]).find((v) => typeof v === 'string') as string | undefined;
    const host = url ? this.hostOf(url)
      : typeof s.config.base_url === 'string' ? this.hostOf(s.config.base_url)
      : trustHost ? this.hostOf(trustHost) : 'local-trust';
    let providerCheck: { ok: boolean | null; detail: string } = {
      ok: null,
      detail: this.trustConfigured(s.config)
        ? 'provider not configured; trust services tested on their own'
        : 'provider not configured',
    };
    let providerAccountId: string | null = null;
    if (typeof s.config.base_url === 'string' && !s.secret) {
      providerCheck = { ok: false, detail: 'provider base URL is entered but no secret is stored' };
    } else if (providerConfigured) {
      const auth = await this.resolveEsignAuth(s.config, this.esignSecrets(s.secret));
      if (auth.error || !auth.header) {
        providerCheck = { ok: false, detail: auth.error ?? 'integration is not fully configured' };
      } else if (!url) {
        providerCheck = { ok: false, detail: 'no validation endpoint configured for this provider' };
      } else {
        const bad = await checkWebhookUrl(url);
        if (bad) providerCheck = { ok: false, detail: `provider URL refused: ${bad}` };
        else {
          try {
            const res = await this.pinnedFetch(url, {
              method: 'GET',
              headers: { Authorization: auth.header },
              signal: AbortSignal.timeout(10_000),
              redirect: 'error',
            });
            const body = (await res.json().catch((err) => { console.warn('external-integrations.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return {}; })) as Json;
            if (!res.ok) providerCheck = { ok: false, detail: `provider answered ${res.status}` };
            else {
              providerCheck = { ok: true, detail: 'provider validation endpoint answered' };
              providerAccountId = this.providerAccountId(provider, body);
            }
          } catch {
            providerCheck = { ok: false, detail: 'provider request failed' };
          }
        }
      }
    }
    const ok = trust.ok && providerCheck.ok !== false
      && (providerCheck.ok === true || this.trustConfigured(s.config));
    const error = ok ? null
      : providerCheck.ok === false ? providerCheck.detail
      : !trust.ok ? 'trust activation test failed'
      : 'nothing is configured to test yet';
    const recorded = await this.door(Prisma.sql`SELECT esign_test_record(${JSON.stringify({
      provider, auth_mode: mode, account_id: providerAccountId ?? accountId,
      endpoint_host: host, ok, error,
    })}::jsonb, ${b.reason}::text) AS r`);
    return { ...recorded, enabled: s.enabled, provider_check: providerCheck, trust_checks: trust.checks };
  }

  async listEsignTests(): Promise<Json> {
    return this.door(Prisma.sql`SELECT esign_tests_json() AS r`);
  }

  /**
   * Provider webhook (migration 12314): HMAC over `<timestamp>.<raw body>` when the provider
   * sends X-Timestamp (tolerance from settings, default 300s), otherwise over the raw body;
   * the secret is the dedicated webhook_secret when configured, else the provider secret.
   * Forged or stale calls are 401 and never reach the database. The idempotency key is the
   * provider delivery id when sent, else the hash of the signed bytes; the database records
   * one event per key, returns duplicates unchanged, and rejects late/out-of-order calls.
   * A completed envelope with landing pending downloads the signed copy through the adapter
   * and lands it exactly once as a slot version. Disabling the provider blocks new work only:
   * a signed callback for an existing envelope is still verified and processed.
   */
  async esignCallback(rawBody: Buffer | undefined, signature: string | undefined,
      timestamp: string | undefined, delivery: string | undefined, body: Json,
      ip: string | null): Promise<Json> {
    const wait = await this.limiter.hit(`ext-webhook:esign:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const s = await this.setting('esign', true);
    if (!s.secret) throw problems.unauthenticated('This integration is off.');
    const secrets = this.esignSecrets(s.secret);
    const webhookSecret = secrets.webhookSecret ?? secrets.apiKey ?? s.secret;
    const raw = rawBody ?? Buffer.alloc(0);
    let signed: Buffer = raw;
    if (timestamp !== undefined && timestamp !== '') {
      const ts = Number(timestamp);
      const tolerance = typeof s.config.esign_webhook_tolerance_seconds === 'number'
        ? s.config.esign_webhook_tolerance_seconds : 300;
      if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > tolerance) {
        throw problems.unauthenticated('The webhook timestamp is stale.');
      }
      signed = Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), raw]);
    }
    const given = (signature ?? '').trim().toLowerCase().replace(/^sha256=/, '');
    const expected = createHmac('sha256', webhookSecret).update(signed).digest('hex');
    const ok = /^[0-9a-f]{64}$/.test(given)
      && timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(expected, 'hex'));
    if (!ok) throw problems.unauthenticated('The webhook signature does not match.');
    const payloadHash = createHash('sha256').update(raw).digest('hex');
    const payload = {
      ...body,
      _provider: typeof body.provider === 'string' ? body.provider
        : (s.config.provider as string) ?? 'generic',
      _idempotency_key: delivery && delivery.trim() ? delivery.trim() : payloadHash,
      _payload_hash: payloadHash,
    };
    const env = await this.doorJob(
      Prisma.sql`SELECT esign_callback(${JSON.stringify(payload)}::jsonb) AS r`, 'esign_callback');
    if (env.status === 'completed' && env.landing_status === 'pending'
        && typeof env.id === 'string' && typeof env.external_id === 'string') {
      const landed = await this.landSignedCopy(env.id, env.external_id);
      return { ...env, ...landed };
    }
    return env;
  }

  /**
   * Trust enforcement on a verified landed signature: every require_* switch
   * the admin set is checked against the signer certificate and the entered
   * endpoints (chain to the CA bundle, RFC 3161 timestamp presence + TSA
   * entered, OCSP good, CRL signature + signer not revoked + CRL in date).
   * Any failure is returned as the landing error and the copy stays pending,
   * so fixing Settings and retrying lands it; nothing unverified is claimed.
   */
  private async trustLandingError(config: Json, secret: string | null,
      signerPem: string | undefined, hasTimestamp: boolean): Promise<string | null> {
    const secrets = this.esignSecrets(secret);
    const basic = (u: string | null, pw: string | null): Record<string, string> =>
      (u && pw ? { Authorization: `Basic ${Buffer.from(`${u}:${pw}`, 'utf8').toString('base64')}` } : {});
    if (config.trust_require_timestamp === true) {
      if (!hasTimestamp) return 'timestamp is required but the signature carries no timestamp token';
      if (typeof config.trust_tsa_url !== 'string') return 'timestamp is required but no TSA URL is entered';
    }
    const needSigner = config.trust_require_chain === true
      || config.trust_require_ocsp === true || config.trust_require_crl === true;
    if (!needSigner) return null;
    const leaf = signerPem ? parsePemCertificates(signerPem)[0] : undefined;
    if (!leaf) return 'no signer certificate in the signature';
    const caChecked = typeof config.trust_ca_pem === 'string' && config.trust_ca_pem.trim()
      ? parsePemCertificatesChecked(config.trust_ca_pem) : null;
    const intChecked = typeof config.trust_intermediate_pem === 'string' && config.trust_intermediate_pem.trim()
      ? parsePemCertificatesChecked(config.trust_intermediate_pem) : null;
    if ([caChecked, intChecked].some((c) => c !== null
        && (c.invalidBlocks > 0 || c.strayText || c.certificates.length === 0))) {
      return 'a configured certificate bundle cannot be read';
    }
    const roots = caChecked?.certificates ?? [];
    const intermediates = intChecked?.certificates ?? [];
    if (config.trust_require_chain === true) {
      const verdict = verifyCertificateChain(leaf, intermediates, roots);
      if (!verdict.verified) return `chain: ${verdict.detail}`;
    }
    const issuer = [...intermediates, ...roots].find((c) => c.subject === leaf.issuer);
    if (config.trust_require_ocsp === true) {
      if (typeof config.trust_ocsp_url !== 'string') return 'OCSP is required but no responder URL is entered';
      if (!issuer) return 'OCSP issuer certificate is not in the configured bundle';
      const bad = await checkWebhookUrl(config.trust_ocsp_url);
      if (bad) return `OCSP URL refused: ${bad}`;
      try {
        const res = await this.pinnedFetch(config.trust_ocsp_url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/ocsp-request', ...basic(secrets.ocspUsername, secrets.ocspPassword) },
          body: buildOcspRequest(leaf, issuer),
          signal: AbortSignal.timeout(15_000), redirect: 'error',
        });
        if (!res.ok) return `OCSP responder answered ${res.status}`;
        const verdict = parseOcspResponse(Buffer.from(await res.arrayBuffer()), { leaf, issuer });
        if (!verdict.ok) return verdict.detail;
      } catch { return 'OCSP request failed'; }
    }
    if (config.trust_require_crl === true) {
      if (typeof config.trust_crl_url !== 'string') return 'CRL is required but no CRL URL is entered';
      const ca = issuer ?? roots[0];
      if (!ca) return 'CRL verification needs the CA bundle';
      const bad = await checkWebhookUrl(config.trust_crl_url);
      if (bad) return `CRL URL refused: ${bad}`;
      try {
        const res = await this.pinnedFetch(config.trust_crl_url, {
          method: 'GET', signal: AbortSignal.timeout(15_000), redirect: 'error',
        });
        if (!res.ok) return `CRL endpoint answered ${res.status}`;
        const verdict = parseCrl(Buffer.from(await res.arrayBuffer()), ca);
        if (!verdict.ok) return verdict.detail;
        const serial = leaf.serialNumber.toUpperCase().replace(/^0+/, '');
        if (verdict.revoked_serials.some((r) => r.replace(/^0+/, '') === serial)) {
          return 'signer certificate is revoked on the CRL';
        }
        if (verdict.next_update) {
          const m = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(verdict.next_update)
            ?? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(verdict.next_update);
          if (m) {
            const year = m[1]!.length === 2 ? 2000 + Number(m[1]) : Number(m[1]);
            const next = Date.UTC(year, Number(m[2]) - 1, Number(m[3]),
              Number(m[4]), Number(m[5]), Number(m[6]));
            if (next <= Date.now()) return 'CRL is out of date (nextUpdate passed)';
          }
        }
      } catch { return 'CRL request failed'; }
    }
    return null;
  }

  /** Downloads the signed copy through the envelope adapter and lands it once (12314). */
  private async landSignedCopy(envelopeId: string, externalId: string): Promise<Json> {
    const adapter = await this.esignAdapterConfig(envelopeId, 'esign_callback');
    const template = adapter.config.esign_download_path as string | undefined;
    if (!template) return { landing_status: 'pending', landing_error: 'no download path configured' };
    const got = await this.esignProviderCall(adapter.config, adapter.secret, 'GET',
      this.esignPath(template, externalId));
    if (!got.ok || !got.bytes) {
      return { landing_status: 'pending', landing_error: got.error };
    }
    const sha256 = createHash('sha256').update(got.bytes).digest('hex');
    const config = adapter.config;
    const anyRequire = ['trust_require_chain', 'trust_require_timestamp',
      'trust_require_ocsp', 'trust_require_crl'].some((k) => config[k] === true);
    const caChecked = typeof config.trust_ca_pem === 'string' && config.trust_ca_pem.trim()
      ? parsePemCertificatesChecked(config.trust_ca_pem) : null;
    const intChecked = typeof config.trust_intermediate_pem === 'string' && config.trust_intermediate_pem.trim()
      ? parsePemCertificatesChecked(config.trust_intermediate_pem) : null;
    if (anyRequire && [caChecked, intChecked].some((c) => c !== null
        && (c.invalidBlocks > 0 || c.strayText || c.certificates.length === 0))) {
      return { landing_status: 'pending', landing_error: 'a configured certificate bundle cannot be read' };
    }
    const anchors = {
      roots: caChecked?.certificates ?? [],
      intermediates: intChecked?.certificates ?? [],
    };
    const isPdf = got.bytes.subarray(0, 5).toString('latin1') === '%PDF-';
    // PAdES for a signed PDF, CAdES (attached CMS) for a .p7s signed copy: the
    // admin switch for that format decides whether crypto verification runs,
    // and a required trust check can never be satisfied by a switched-off
    // verifier (fail closed, landing stays pending for a Settings fix).
    let verified = false;
    let detail: string;
    let signerPem: string | undefined;
    let hasTimestamp = false;
    if (isPdf) {
      if (config.trust_pades_enabled === false) {
        if (anyRequire) {
          return { landing_status: 'pending', landing_error: 'PAdES verification is off in settings but trust requirements are set' };
        }
        detail = 'PAdES verification off in settings; landed without crypto verification';
      } else {
        const pades = verifyPadesSignature(got.bytes, {
          requireTimestamp: config.trust_require_timestamp === true, anchors,
        });
        verified = pades.verified;
        detail = pades.detail;
        signerPem = pades.signer_certificate_pem;
        hasTimestamp = pades.has_timestamp === true;
      }
    } else if (config.trust_cades_enabled === false) {
      if (anyRequire) {
        return { landing_status: 'pending', landing_error: 'CAdES verification is off in settings but trust requirements are set' };
      }
      detail = 'CAdES verification off in settings; landed without crypto verification';
    } else {
      const cades = verifyCadesAttached(got.bytes, {
        requireTimestamp: config.trust_require_timestamp === true, anchors,
      });
      verified = cades.verified;
      detail = cades.detail;
      signerPem = cades.signer_certificate_pem;
      hasTimestamp = cades.has_timestamp === true;
    }
    if (anyRequire) {
      if (!verified) {
        return { landing_status: 'pending', landing_error: `trust requirements are set but the signature did not verify: ${detail}` };
      }
      const trustError = await this.trustLandingError(config, adapter.secret, signerPem, hasTimestamp);
      if (trustError) return { landing_status: 'pending', landing_error: trustError };
      detail = `${detail}; trust requirements enforced (chain/timestamp/OCSP/CRL as set)`;
    }
    // Deterministic key: a retried landing overwrites the same object, never orphans.
    const ext = isPdf ? 'pdf' : 'p7s';
    const key = `esign/${envelopeId}/signed.${ext}`;
    await this.storage.store.put(key, got.bytes);
    return this.doorJob(Prisma.sql`SELECT esign_land(${envelopeId}::uuid,
      ${JSON.stringify({
        storage_key: key, original_name: `signed.${ext}`,
        mime_type: got.contentType ?? (isPdf ? 'application/pdf' : 'application/pkcs7-signature'),
        size_bytes: got.bytes.length, sha256, ext,
        pdf_crypto_verified: verified, pdf_crypto_detail: detail,
      })}::jsonb) AS r`, 'esign_callback');
  }

  // ---- Envelope lifecycle doors (migration 12314) ----
  async voidEnvelope(id: string, raw: unknown): Promise<Json> {
    parse(z.string().uuid(), id);
    const b = parse(voidBody, raw);
    const env = await this.door(Prisma.sql`SELECT esign_void(${id}::uuid, ${b.reason}::text,
      ${b.second_approver_id ?? null}::uuid) AS r`);
    let providerVoid: string | null = null;
    if (typeof env.external_id === 'string' && env.external_id) {
      const adapter = await this.esignAdapterConfig(id);
      const template = adapter.config.esign_void_path as string | undefined;
      if (template) {
        const r = await this.esignProviderCall(adapter.config, adapter.secret, 'POST',
          this.esignPath(template, env.external_id), { reason: b.reason });
        providerVoid = r.ok ? 'ok' : r.error;
      }
    }
    return { ...env, provider_void: providerVoid };
  }

  async supersedeEnvelope(id: string, raw: unknown): Promise<Json> {
    parse(z.string().uuid(), id);
    const b = parse(supersedeBody, raw);
    const { reason, ...overrides } = b;
    return this.door(Prisma.sql`SELECT esign_supersede(${id}::uuid,
      ${JSON.stringify(overrides)}::jsonb, ${reason}::text) AS r`);
  }

  async verifyEnvelope(id: string): Promise<Json> {
    parse(z.string().uuid(), id);
    return this.door(Prisma.sql`SELECT esign_verify(${id}::uuid) AS r`);
  }

  async listEnvelopeEvents(id: string): Promise<Json> {
    parse(z.string().uuid(), id);
    return this.door(Prisma.sql`SELECT esign_events_json(${id}::uuid) AS r`);
  }

  /**
   * Expiry + reminder + escalation sweep (migration 12314). Runs automatically every hour
   * from the JobsService policy tick as the signed esign_sweep job; the endpoint is the same
   * pass on demand. Due reminders go to the provider, pending landings are retried, and an
   * auto-superseded replacement round is sent at once: no manual middle step anywhere.
   */
  async sweepEnvelopes(job = false): Promise<Json> {
    const q = Prisma.sql`SELECT esign_sweep() AS r`;
    const r = job ? await this.doorJob(q, 'esign_sweep') : await this.door(q);
    const reminders = (r.reminders as Json[]) ?? [];
    for (const item of reminders) {
      if (typeof item.id !== 'string' || typeof item.external_id !== 'string') continue;
      const adapter = await this.esignAdapterConfig(item.id);
      const template = adapter.config.esign_reminder_path as string | undefined;
      if (!template) { item.provider_reminder = 'not_configured'; continue; }
      const sent = await this.esignProviderCall(adapter.config, adapter.secret, 'POST',
        this.esignPath(template, item.external_id), { reminder_count: item.reminder_count });
      item.provider_reminder = sent.ok ? 'ok' : sent.error;
    }
    for (const item of ((r.landing_pending as Json[]) ?? [])) {
      if (typeof item.id === 'string' && typeof item.external_id === 'string') {
        const landed = await this.landSignedCopy(item.id, item.external_id);
        item.landing_status = landed.landing_status;
      }
    }
    for (const item of ((r.auto_superseded as Json[]) ?? [])) {
      if (typeof item.id !== 'string') continue;
      try {
        const sent = await this.sendEnvelopeAsJob(item.id);
        item.sent_status = sent.status;
      } catch {
        item.sent_status = 'draft';
      }
    }
    return r;
  }

  /** Sends an auto-raised replacement round from the sweep job (no signed-in person). */
  private async sendEnvelopeAsJob(id: string): Promise<Json> {
    const env = await this.doorJob(
      Prisma.sql`SELECT esign_get(${id}::uuid) AS r`, 'esign_sweep').catch((err) => { console.warn('external-integrations.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return null; });
    const adapter = await this.esignAdapterConfig(id, 'esign_sweep');
    if (!env || env.status !== 'draft'
        || (typeof env.external_id === 'string' && env.external_id)
        || adapter.adapterEnabled === false || !adapter.secret
        || typeof adapter.config.base_url !== 'string') {
      return { status: typeof env?.status === 'string' ? env.status : 'draft' };
    }
    const { externalId, error } = await this.esignPush(id, env, adapter);
    return this.doorJob(Prisma.sql`SELECT esign_mark_sent(${id}::uuid,
      ${externalId}::text, ${error}::text) AS r`, 'esign_sweep');
  }

  async listEsignAdapters(): Promise<Json> {
    return this.door(Prisma.sql`SELECT esign_adapters_json() AS r`);
  }

  async saveEsignAdapter(raw: unknown): Promise<Json> {
    const b = parse(adapterBody, raw);
    // Same trust gate as the global setting, on the merged config the adapter
    // will actually run with (adapter values over the global setting).
    const global = await this.setting('esign');
    this.validateTrustConfig({ ...global.config, ...(b.config as Json) }, b.enabled);
    const enc = b.secret
      ? encryptSecret(this.encKey(), 'ext:esign:adapter', Buffer.from(b.secret, 'utf8')) : null;
    const payload = {
      scope_kind: b.scope_kind, scope_id: b.scope_id ?? '', provider: b.provider,
      enabled: b.enabled, config: b.config,
    };
    return this.door(Prisma.sql`SELECT esign_adapter_save(${JSON.stringify(payload)}::jsonb,
      ${enc}::text, ${b.clear_secret}::boolean, ${b.reason}::text) AS r`);
  }

  async listEsignPolicies(): Promise<Json> {
    return this.door(Prisma.sql`SELECT esign_policies_json() AS r`);
  }

  async saveEsignPolicy(raw: unknown): Promise<Json> {
    const b = parse(policyBody, raw);
    const { reason, ...payload } = b;
    return this.door(Prisma.sql`SELECT esign_policy_save(
      ${JSON.stringify({ ...payload, scope_id: b.scope_id ?? '' })}::jsonb, ${reason}::text) AS r`);
  }

  // ---- Two-way sync (FT-34 ERP, FT-42 tracker) ----
  private syncKind(raw: string): 'erp' | 'jira' {
    if (raw !== 'erp' && raw !== 'jira') throw problems.notFound();
    return raw;
  }

  async saveLink(rawKind: string, raw: unknown): Promise<Json> {
    const system = this.syncKind(rawKind);
    const b = parse(linkBody, raw);
    const payload = { ...b, system };
    return this.door(Prisma.sql`SELECT sync_link_save(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
  }

  async listLinks(rawKind: string): Promise<Json> {
    const system = this.syncKind(rawKind);
    return this.door(Prisma.sql`SELECT sync_links_json(${system}::text) AS r`);
  }

  /** Pushes one link to the provider and records the result; the event log is the audit trail. */
  async pushLink(rawKind: string, linkId: string, raw: unknown): Promise<Json> {
    const system = this.syncKind(rawKind);
    parse(z.string().uuid(), linkId);
    const b = parse(pushBody, raw);
    const ev = await this.door(Prisma.sql`SELECT sync_event_outbound(${linkId}::uuid, ${randomUUID()}::text,
      ${JSON.stringify(b.payload)}::jsonb, ${b.reason}::text) AS r`);
    const s = await this.setting(system);
    let error: string | null = null;
    if (!s.secret || typeof s.config.base_url !== 'string') {
      error = 'integration is not fully configured';
    } else {
      const url = `${s.config.base_url.replace(/\/$/, '')}${(s.config.push_path as string) ?? '/sync'}`;
      const bad = await checkWebhookUrl(url);
      if (bad) error = `provider URL refused: ${bad}`;
      else {
        try {
          const res = await this.pinnedFetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.secret}` },
            body: JSON.stringify({
              system, entity_type: ev.entity_type, local_id: ev.local_id,
              external_id: ev.external_id, external_key: ev.external_key, payload: b.payload,
              ...(system === 'jira' ? { project_key: s.config.project_key } : { company_code: s.config.company_code }),
            }),
            signal: AbortSignal.timeout(10_000),
            redirect: 'error',
          });
          if (!res.ok) error = `provider answered ${res.status}`;
        } catch {
          error = 'provider request failed';
        }
      }
    }
    const marked = await this.door(Prisma.sql`SELECT sync_event_mark(${ev.event_id as string}::uuid,
      ${error ? 'failed' : 'sent'}::text, ${error ?? 'pushed'}::text) AS r`);
    return { ...ev, ...marked };
  }

  private async requireWebhook(kind: ExtKind, rawBody: Buffer | undefined, signature: string | undefined, ip: string | null): Promise<void> {
    const wait = await this.limiter.hit(`ext-webhook:${kind}:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const s = await this.setting(kind, true);
    if (!s.enabled || !s.secret) throw problems.unauthenticated('This integration is off.');
    const given = (signature ?? '').trim().toLowerCase().replace(/^sha256=/, '');
    const expected = createHmac('sha256', s.secret).update(rawBody ?? Buffer.alloc(0)).digest('hex');
    const ok = /^[0-9a-f]{64}$/.test(given) && timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(expected, 'hex'));
    if (!ok) throw problems.unauthenticated('The webhook signature does not match.');
  }

  async syncWebhook(rawKind: string, rawBody: Buffer | undefined, signature: string | undefined,
    delivery: string | undefined, body: Json, ip: string | null): Promise<Json> {
    const system = this.syncKind(rawKind);
    await this.requireWebhook(system, rawBody, signature, ip);
    const payload = {
      system,
      event_type: typeof body.event_type === 'string' ? body.event_type : 'update',
      external_id: body.external_id, external_key: body.external_key,
      entity_type: body.entity_type, local_id: body.local_id,
      external_version: body.external_version, base_version: body.base_version,
      // Replay closure: the dedup key is bound to the signed bytes, never to the unsigned delivery header.
      dedup_key: createHash('sha256').update(rawBody ?? Buffer.alloc(0)).digest('hex'),
      payload: (body.payload as Json) ?? {},
    };
    return this.doorJob(Prisma.sql`SELECT sync_event_inbound(${JSON.stringify(payload)}::jsonb) AS r`, 'sync_inbound');
  }

  /**
   * The stored secret is one JSON envelope so the webhook URL and the inbound credentials both stay
   * encrypted in the single secret slot (never returned): {"webhook_url", "bot_token?", "signing_secret?"}.
   */
  private secretEnvelope(raw: string | null): Json {
    if (!raw) throw new ProblemException(500, 'internal_error', { detail: 'The stored integration secret cannot be read.' });
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      return parsed as Json;
    } catch {
      throw new ProblemException(500, 'internal_error', { detail: 'The stored integration secret cannot be read.' });
    }
  }

  // ---- Team chat (migration 9619) ----
  private teamsCard(config: Json, b: { event_type: string; entity_type?: string; local_id?: string; title: string; text: string }): Json {
    const where = b.entity_type ? `${b.entity_type}${b.local_id ? ` ${b.local_id}` : ''}` : 'Sham';
    if (config.message_format === 'text') return { text: `${b.title}\n${b.text}` };
    return {
      '@type': 'MessageCard', '@context': 'https://schema.org/extensions', summary: b.title, themeColor: '0078D4',
      sections: [{ activityTitle: b.title, activitySubtitle: `${b.event_type} · ${where}`, text: b.text }],
    };
  }

  /** Posts one notification to the configured channel; a provider failure keeps the message queued with the error. */
  async teamsNotify(raw: unknown): Promise<Json> {
    const b = parse(notifyBody, raw);
    const s = await this.setting('teams');
    if (!s.enabled || !s.secret) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Team chat is off. A System Admin enables it in Settings first.' });
    }
    const env = this.secretEnvelope(s.secret);
    const webhookUrl = typeof env.webhook_url === 'string' ? env.webhook_url : '';
    if (!/^https:\/\/[^/\s]+/.test(webhookUrl)) {
      throw problems.validation([{ path: '/config/webhook_url', code: 'invalid', message: 'A Teams incoming-webhook URL is required.' }]);
    }
    const allowed = (s.config.notify_on as string[] | undefined) ?? [...NOTIFY_EVENTS];
    if (!allowed.includes(b.event_type)) {
      throw problems.validation([{ path: '/event_type', code: 'invalid', message: 'This event type is not enabled for Team chat.' }]);
    }
    const created = await this.door(Prisma.sql`SELECT teams_message_create(${JSON.stringify({
      channel: s.config.channel, team_name: s.config.team_name, entity_type: b.entity_type,
      local_id: b.local_id, event_type: b.event_type, title: b.title, text: b.text,
      dedup_key: randomUUID(), payload: {},
    })}::jsonb, ${b.reason}::text) AS r`);
    const bad = await checkWebhookUrl(webhookUrl);
    let error: string | null = bad ? `provider URL refused: ${bad}` : null;
    if (!error) {
      try {
        const res = await this.pinnedFetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(this.teamsCard(s.config, b)),
          signal: AbortSignal.timeout(10_000),
          redirect: 'error',
        });
        if (!res.ok) error = `provider answered ${res.status}`;
      } catch {
        error = 'provider request failed';
      }
    }
    return this.door(Prisma.sql`SELECT teams_message_mark(${created.id as string}::uuid,
      ${error ? 'failed' : 'sent'}::text, ${error ?? 'posted'}::text) AS r`);
  }

  async teamsMessages(): Promise<Json> {
    return this.door(Prisma.sql`SELECT teams_messages_json() AS r`);
  }

  /** Verifies a Teams outgoing-webhook call: HMAC-SHA256 over the raw body with the security token. */
  private async requireTeamsWebhook(authHeader: string | undefined, rawBody: Buffer | undefined, ip: string | null): Promise<void> {
    const wait = await this.limiter.hit(`ext-webhook:teams:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const s = await this.setting('teams', true);
    const env = s.secret ? this.secretEnvelope(s.secret) : {};
    const token = typeof env.security_token === 'string' ? env.security_token : '';
    if (!s.enabled || !token) throw problems.unauthenticated('This integration is off.');
    const given = (authHeader ?? '').trim().replace(/^HMAC /i, '');
    const expected = createHmac('sha256', token).update(rawBody ?? Buffer.alloc(0)).digest('base64');
    const ok = given.length === expected.length
      && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
    if (!ok) throw problems.unauthenticated('The webhook signature does not match.');
  }

  async teamsWebhook(authHeader: string | undefined, rawBody: Buffer | undefined, body: Json, ip: string | null): Promise<Json> {
    await this.requireTeamsWebhook(authHeader, rawBody, ip);
    const payload = {
      channel: typeof body.channelName === 'string' ? body.channelName : typeof body.channel === 'string' ? body.channel : null,
      team_name: typeof body.teamName === 'string' ? body.teamName : null,
      entity_type: typeof body.entity_type === 'string' ? body.entity_type : null,
      local_id: typeof body.local_id === 'string' ? body.local_id : null,
      event_type: typeof body.event_type === 'string' ? body.event_type : 'message',
      title: typeof body.title === 'string' ? body.title : '',
      text: typeof body.text === 'string' ? body.text : '',
      // Replay closure: the dedup key is bound to the signed bytes, never to an unsigned header.
      dedup_key: createHash('sha256').update(rawBody ?? Buffer.alloc(0)).digest('hex'),
      payload: body,
    };
    return this.doorJob(Prisma.sql`SELECT teams_event_inbound(${JSON.stringify(payload)}::jsonb) AS r`, 'teams_inbound');
  }

  // ---- Release management (FT-43) ----
  async listReleases(): Promise<Json> {
    return this.door(Prisma.sql`SELECT releases_json() AS r`);
  }

  async releaseHub(): Promise<Json> {
    return this.door(Prisma.sql`SELECT release_hub_json() AS r`);
  }

  async createRelease(raw: unknown): Promise<Json> {
    const b = parse(releaseBody, raw);
    return this.door(Prisma.sql`SELECT release_save(${JSON.stringify(b)}::jsonb, ${b.reason}::text) AS r`);
  }

  async updateRelease(id: string, raw: unknown): Promise<Json> {
    parse(z.string().uuid(), id);
    const b = parse(releaseBody, raw);
    return this.door(Prisma.sql`SELECT release_save(${JSON.stringify({ ...b, id })}::jsonb, ${b.reason}::text) AS r`);
  }

  async saveReleaseItem(id: string, raw: unknown): Promise<Json> {
    parse(z.string().uuid(), id);
    const b = parse(releaseItemBody, raw);
    const payload = { ...b, release_id: id };
    return this.door(Prisma.sql`SELECT release_item_save(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
  }
}
