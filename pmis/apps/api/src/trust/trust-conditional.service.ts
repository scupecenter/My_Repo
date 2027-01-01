import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Client as PgClient } from 'pg';
import { createPrivateKey, createPublicKey, generateKeyPairSync, hkdfSync, randomUUID } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import { isSigningPurpose, keyAlerts, maySignNew, mayVerifyOld, normalizeRotationSettings, type KeyPurpose, type KeyRecord } from './key-rotation';
import { KeyProviderUnavailable, normalizeKeyProviderSettings, pinnedExternalSigner, signWithProvider, verifyWithProvider, type ExternalSigner, type KeyProviderSettings } from './key-provider';
import { nativeKeySigner, nativeKeyWrapper, NATIVE_KEY_PROVIDERS } from './kms-adapters';
import { createHash } from 'node:crypto';
import { configurePurposeSigningDoor, type RoutedSignature } from './signing-consumer';
import { requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/pinned-https';
import { configureExcelSigningKeys } from '../imports/excel-identity';
import { configureVendorPublicKeys } from '../sales-readiness/signed-license';
import { credentialBody, credentialMessage, issueCredential, normalizeVcSettings, verifyCredential, type Credential } from './verifiable-credential';
import { createSealVault, isVaultEnvelope, openSealedSecret, sealSecret, noteSealVaultState, unlockSealVault, unwrapSealKeyForHost, wrapSealKeyForHost, verifySealKey, wrapKmsCredentialForHost, unwrapKmsCredentialForHost, type SealUnlockMode, type SealVaultRecord } from './trust-seal';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { decryptSecretEnvelope, encryptSecretEnvelope, envelopeMetadata, isSecretEnvelope, rewrapSecretEnvelope } from './envelope';
import { KekProvider, normalizeKekSettings, restoreKekBlockers, type KekSettings, type VaultTransitDoor } from './kek-provider';
import { readFileSync, statSync } from 'node:fs';
import { checkVerifiedSvcClient, hashSecret, issueSvcAssertion, newClientSecret, normalizeSvcSettings, SVC_DEFAULTS, QuotaWindow, verifySvcAssertion } from './oauth-service';
import { loggedFallback } from '../common/logged-fallback';

/**
 * Conditional trust slices (items 4,6,7,20,21): one settings/status door. Every slice is off or
 * inert until its condition is imposed in settings; the registry holds purposes and key ids only,
 * never private material.
 */
@Injectable()
export class TrustConditionalService implements OnModuleInit, OnModuleDestroy {
  private readonly svcQuota = new QuotaWindow();
  constructor(private readonly db: DbDoorService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** Register the routed signing door so consumers outside this slice reach the imposed provider. */
  private sealListener: PgClient | undefined;
  private sealListenerStopped = false;
  private sealReconnectTimer: NodeJS.Timeout | undefined;
  onModuleInit() {
    // ARC-06: automatic unlock at start in every PROCESS_ROLE (api/worker/all),
    // then LISTEN trust_seal so a setup/unlock/lock/rotation in another process
    // is applied here without a restart (host_key re-unwraps; lock drops).
    void this.autoUnlockSealVault().catch(loggedFallback('trust-conditional:autoUnlockSealVault', undefined));
    void this.listenSealChanges().catch(loggedFallback('trust-conditional:listenSealChanges', undefined));
    void this.applySealedActivationKeys().catch(loggedFallback('trust-conditional:applySealedActivationKeys', undefined));
    configurePurposeSigningDoor({
      sign: (purpose, message, localSign) => this.signForPurpose(purpose, message, localSign),
      verify: (purpose, message, signature, keyVersion, localVerify) =>
        this.verifyForPurpose(purpose, message, signature, keyVersion, localVerify),
    });
  }

  async onModuleDestroy(): Promise<void> {
    this.sealListenerStopped = true;
    if (this.sealReconnectTimer) clearTimeout(this.sealReconnectTimer);
    if (this.sealListener) await this.sealListener.end().catch(loggedFallback('trust-conditional:sealListenerEnd', undefined));
    this.sealListener = undefined;
  }

  /** ARC-06: pg_notify('trust_seal') listener in every process; a dropped
   * listener reconnects with bounded backoff and re-runs auto-unlock, so a
   * setup/unlock/lock/rotation in another process is never missed for long. */
  private async listenSealChanges(attempt = 0): Promise<void> {
    if (this.sealListenerStopped) return;
    try {
      const client = new PgClient({ connectionString: this.config.databaseUrl });
      this.sealListener = client;
      client.on('notification', (msg) => {
        if (msg.channel !== 'trust_seal') return;
        if (msg.payload === 'lock') {
          this.removeVaultFileKey();
          this.unlockedSealKey?.fill(0);
          this.unlockedSealKey = null;
          void this.sealStatus().catch(loggedFallback('trust-conditional:sealStatus', undefined));
        } else {
          void this.autoUnlockSealVault().catch(loggedFallback('trust-conditional:autoUnlockSealVault', undefined));
        }
      });
      let reconnecting = false;
      const reconnect = () => {
        if (reconnecting) return; // 'error' and 'end' both fire for one drop
        reconnecting = true;
        if (this.sealListener === client) this.sealListener = undefined;
        if (this.sealListenerStopped) return;
        const delay = Math.min(30000, 1000 * 2 ** Math.min(attempt, 5));
        this.sealReconnectTimer = setTimeout(() => {
          void this.autoUnlockSealVault().catch(loggedFallback('trust-conditional:autoUnlockSealVault', undefined));
          void this.listenSealChanges(attempt + 1).catch(loggedFallback('trust-conditional:listenSealChanges', undefined));
        }, delay);
        this.sealReconnectTimer.unref?.();
      };
      client.on('error', reconnect);
      client.on('end', reconnect);
      await client.connect();
      await client.query('LISTEN trust_seal');
    } catch {
      this.sealListener = undefined;
      if (!this.sealListenerStopped) {
        const delay = Math.min(30000, 1000 * 2 ** Math.min(attempt, 5));
        this.sealReconnectTimer = setTimeout(() => {
          void this.listenSealChanges(attempt + 1).catch(loggedFallback('trust-conditional:listenSealChanges', undefined));
        }, delay);
        this.sealReconnectTimer.unref?.();
      }
    }
  }

  private externalSigner(secret: string | null): ExternalSigner {
    const transport = { resolve: resolveWebhookUrl, request: (target: unknown, opts: never) => requestPinnedHttpsBody(target as never, opts) };
    const generic = pinnedExternalSigner(transport as never, secret);
    const native = nativeKeySigner(transport as never, secret);
    const route = (provider: string, _endpoint: string) =>
      (NATIVE_KEY_PROVIDERS as string[]).includes(provider) ? native : generic;
    return {
      sign: (input) => route(input.provider, input.endpoint).sign(input),
      verify: (input) => route(input.provider, input.endpoint).verify!(input),
    };
  }

  /** Config fingerprint (package 39, point 4): a test result is bound to the exact provider/key/endpoint/algorithm/region it probed. */
  private keyProviderFingerprint(cfg: KeyProviderSettings, purpose: string): string {
    const c = cfg.by_purpose[purpose];
    return createHash('sha256').update(JSON.stringify({
      purpose, provider: c?.provider ?? null, key_id: c?.key_id ?? null,
      endpoint: c?.endpoint ?? null, key_version: c?.key_version ?? null,
      algorithm: c?.algorithm ?? null, region: c?.region ?? null,
    })).digest('hex').slice(0, 32);
  }

  /**
   * Registry guard: when the purpose has registered keys, signing needs an
   * active key that may sign new artefacts and verification needs a key of
   * that key_version still inside its verify overlap (never compromised).
   * With no registered key the settings alone govern, so imposing a provider
   * before registering a key still signs through the provider, fail-closed.
   */
  private async registryGuard(purpose: KeyPurpose, mode: 'sign' | 'verify', keyVersion: number | null) {
    const keys = await this.db.queryRows<KeyRecord[]>(Prisma.sql`
      SELECT purpose, kid, key_version, status, created_at, expires_at, verify_until
      FROM trust_keys WHERE purpose = ${purpose}`).catch(loggedFallback('trust-conditional:registryGuardKeys', [] as KeyRecord[]));
    if (keys.length === 0) return null;
    const rotation = normalizeRotationSettings(await this.setting('trust.key_rotation'));
    if (mode === 'sign') {
      const active = keys.find((k) => k.status === 'active' && maySignNew(k, rotation));
      if (!active) throw new KeyProviderUnavailable(`No active key may sign new artefacts for ${purpose}; signing stops.`);
      return active;
    }
    const match = keys.find((k) => (keyVersion === null || (k.key_version ?? 1) === keyVersion) && mayVerifyOld(k));
    if (!match) throw new KeyProviderUnavailable(`No key inside its verify overlap for ${purpose}; verification stops.`);
    return match;
  }

  /**
   * Only purposes with a real message-signing consumer may carry an imposed
   * external provider (item 11); the rest are registry/rotation purposes and
   * imposing a signer for them would sign nothing, so it is refused plainly.
   */
  private assertSigningPurpose(purpose: string) {
    if (!isSigningPurpose(purpose)) {
      throw problems.badRequest(
        `Purpose ${purpose} has no message-signing consumer in this system, so an external key provider cannot be imposed for it.`);
    }
  }

  /** Routed consumer signing (item 11): imposed provider or fail-closed, local only when not imposed. */
  async signForPurpose(purpose: KeyPurpose, message: Buffer,
    localSign: () => { signature: Buffer; kid: string }): Promise<RoutedSignature> {
    const cfg = normalizeKeyProviderSettings(await this.setting('trust.key_provider'));
    const choice = cfg.by_purpose[purpose];
    if (choice && choice.provider !== 'local') this.assertSigningPurpose(purpose);
    if (!cfg.imposed || !choice || choice.provider === 'local') {
      if (cfg.imposed) {
        // signWithProvider throws the fail-closed verdict for a local purpose.
        await signWithProvider(cfg, purpose, message, { localSign: () => localSign().signature });
      }
      const local = localSign();
      return { signature: local.signature, provider: 'local', key_version: null, kid: local.kid };
    }
    const active = await this.registryGuard(purpose, 'sign', choice.key_version ?? null);
    const secret = await this.readSecret('key_provider');
    const r = await signWithProvider(cfg, purpose, message, {
      localSign: () => { throw new KeyProviderUnavailable('Local fallback is refused while a key provider is imposed.'); },
      external: this.externalSigner(secret),
    });
    return { signature: r.signature, provider: r.provider,
      key_version: r.key_version ?? active?.key_version ?? null, kid: active?.kid ?? choice.key_id ?? null };
  }

  /** Routed consumer verification of a provider-issued artefact, inside the rotation overlap. */
  async verifyForPurpose(purpose: KeyPurpose, message: Buffer, signature: Buffer, keyVersion: number | null,
    localVerify: (message: Buffer, signature: Buffer) => boolean) {
    const cfg = normalizeKeyProviderSettings(await this.setting('trust.key_provider'));
    const choice = cfg.by_purpose[purpose];
    if (choice && choice.provider !== 'local') this.assertSigningPurpose(purpose);
    if (!choice || choice.provider === 'local') {
      throw new KeyProviderUnavailable(`Purpose ${purpose} has no external key provider configured; verification stops.`);
    }
    await this.registryGuard(purpose, 'verify', keyVersion);
    const secret = await this.readSecret('key_provider');
    return verifyWithProvider(cfg, purpose, message, signature, {
      localVerify, external: this.externalSigner(secret), keyVersion: keyVersion ?? undefined,
    });
  }

  /** Every trust write is a System Admin act (activation audit): a signed-in user alone never registers, revokes or reconfigures trust. */
  private requireAdmin(auth: AuthContext) {
    if (!auth.state.isAdmin) throw problems.forbidden('action_forbidden', 'Trust settings are System Admin only.');
  }

  private async setting(key: string): Promise<unknown> {
    const rows = await this.db.queryRows<{ v: unknown }[]>(Prisma.sql`SELECT value AS v FROM settings WHERE key = ${key}`).catch(loggedFallback('trust-conditional:settingRead', []));
    return rows[0]?.v;
  }

  async status() {
    const keys = await this.db.queryRows<KeyRecord[]>(Prisma.sql`
      SELECT purpose, kid, key_version, status, provider, created_at, expires_at, verify_until FROM trust_keys ORDER BY purpose, key_version, created_at`).catch(loggedFallback('trust-conditional:statusKeys', [] as KeyRecord[]));
    const rotation = normalizeRotationSettings(await this.setting('trust.key_rotation'));
    return {
      keys,
      key_rotation: rotation,
      rotation_alerts: keyAlerts(keys, rotation),
      key_provider: normalizeKeyProviderSettings(await this.setting('trust.key_provider')),
      verifiable_credential: normalizeVcSettings(await this.setting('trust.verifiable_credential')),
      oauth_service: normalizeSvcSettings(await this.setting('trust.oauth_service')),
      activation_secrets: await this.secretStatus(),
      seal_vault: await this.sealStatus(),
      kek_provider: normalizeKekSettings(await this.setting('trust.kek_provider')),
      kek_status: (await this.kekProvider()).status(),
      secret_envelopes: await this.secretEnvelopeMetadata(),
      kms_restart_readiness: await this.kmsRestartReadiness(),
    };
  }


  // ---- sealed activation secrets: HSM/KMS credential + VC key ----
  // The screen seal vault is the one vault: no second key seals or opens
  // trust secrets, and a locked vault refuses both directions.
  private async secretStatus(): Promise<Record<string, boolean>> {
    const rows = await this.db.queryRows<{ j: Record<string, boolean> }[]>(
      Prisma.sql`SELECT trust_secret_status() AS j`).catch(loggedFallback('trust-conditional:trust_secret_status', []));
    return rows[0]?.j ?? { key_provider: false, verifiable_credential: false, excel_signing: false, vendor_keys: false };
  }
  /** ARC-06 (decision 806): the unified KEK provider. The KEK is outside
   * the database (local 0400 file default, Docker secret, systemd
   * credential, or Vault transit); only wrapped DEKs are stored. */
  private async kekProvider(): Promise<KekProvider> {
    const cfg = normalizeKekSettings(await this.setting('trust.kek_provider'));
    let vault: VaultTransitDoor | undefined;
    if (cfg.provider === 'vault-transit') {
      vault = {
        wrap: async (dek, keyVersion) => {
          const wrapper = nativeKeyWrapper(
            { resolve: resolveWebhookUrl, request: (target: unknown, opts: never) => requestPinnedHttpsBody(target as never, opts) } as never,
            this.vaultToken(cfg));
          const wrapped = await wrapper.wrap({ provider: 'vault', keyId: cfg.key_id, endpoint: cfg.endpoint, keyVersion, plain: dek });
          return wrapped.toString('utf8');
        },
        unwrap: async (wrapped) => {
          const wrapper = nativeKeyWrapper(
            { resolve: resolveWebhookUrl, request: (target: unknown, opts: never) => requestPinnedHttpsBody(target as never, opts) } as never,
            this.vaultToken(cfg));
          return wrapper.unwrap({ provider: 'vault', keyId: cfg.key_id, endpoint: cfg.endpoint, wrapped: Buffer.from(wrapped, 'utf8') });
        },
      };
    }
    return new KekProvider(cfg, vault, this.config.credentialsDirectory);
  }
  private vaultToken(cfg: KekSettings): string {
    const st = statSync(cfg.token_path);
    if ((st.mode & 0o077) !== 0) throw problems.badRequest('The Vault token file must be owner-only (0400).');
    return readFileSync(cfg.token_path, 'utf8').trim();
  }
  private async secretEnvelopeMetadata(): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const kind of ['key_provider', 'verifiable_credential', 'excel_signing', 'vendor_keys'] as const) {
      const rows = await this.db.queryRows<{ j: string | null }[]>(
        Prisma.sql`SELECT trust_secret_read(${kind}::text) AS j`).catch(loggedFallback('trust-conditional:trust_secret_read', []));
      const enc = rows[0]?.j;
      out[kind] = enc ? (envelopeMetadata(enc) ?? { kind, provider: 'seal-vault-v2', key_id: null, kek_version: null }) : null;
    }
    return out;
  }
  /** POST /trust/seal/rewrap (ARC-06 rotation): re-wrap every stored
   * secret DEK under the current KEK version. No secret is re-entered,
   * returned or logged; older v2 rows convert when the vault is unlocked. */
  async rewrapSecrets(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({ reason: z.string().trim().min(3).max(500) }).strict(), raw);
    const provider = await this.kekProvider();
    if (!provider.settings.enabled) throw problems.badRequest('The KEK provider is disabled in Settings; enable it before re-wrap.');
    const ref = provider.activeRef();
    const kinds = ['key_provider', 'verifiable_credential', 'excel_signing', 'vendor_keys'] as const;
    const results: { kind: string; action: string; kek_version: number | null }[] = [];
    for (const kind of kinds) {
      const rows = await this.db.queryRows<{ j: string | null }[]>(
        Prisma.sql`SELECT trust_secret_read(${kind}::text) AS j`).catch(loggedFallback('trust-conditional:trust_secret_read', []));
      const enc = rows[0]?.j;
      if (!enc) { results.push({ kind, action: 'absent', kek_version: null }); continue; }
      const meta = envelopeMetadata(enc);
      if (meta && meta.kek_version === ref.kek_version && meta.provider === ref.provider && meta.key_id === ref.key_id) {
        results.push({ kind, action: 'already-current', kek_version: meta.kek_version }); continue;
      }
      let next: string | null = null;
      if (isSecretEnvelope(enc)) {
        next = await rewrapSecretEnvelope(enc, ref, (env) => provider.unwrapDek(env),
          (dek, r) => provider.wrapDek(dek, kind, r));
      } else if (isVaultEnvelope(enc) && this.unlockedSealKey) {
        const plain = openSealedSecret(this.unlockedSealKey, kind, enc);
        if (plain !== null) {
          next = await encryptSecretEnvelope(kind, plain, ref, (dek) => provider.wrapDek(dek, kind, ref));
        }
      }
      if (!next) { results.push({ kind, action: 'kept-unreadable', kek_version: meta?.kek_version ?? null }); continue; }
      await this.db.queryRows(Prisma.sql`SELECT trust_secret_save(${kind}::text, ${next}::text, false) AS j`);
      results.push({ kind, action: 'rewrapped', kek_version: ref.kek_version });
    }
    await this.emitTrust('trust_kek_rewrap',
      { provider: ref.provider, key_id: ref.key_id, kek_version: ref.kek_version, results },
      `trust-kek-rewrap:${ref.provider}:${ref.key_id}:${ref.kek_version}:${Date.now()}`);
    return { kek: { provider: ref.provider, key_id: ref.key_id, kek_version: ref.kek_version }, results, reason: b.reason };
  }
  private async saveSecret(kind: 'key_provider' | 'verifiable_credential' | 'excel_signing' | 'vendor_keys', plain: string | null, clear: boolean) {
    let enc: string | null = null;
    if (plain) {
      const provider = await this.kekProvider();
      if (provider.settings.enabled) {
        // ARC-06 envelope: fresh DEK per secret, KEK outside the database.
        const ref = provider.activeRef();
        enc = await encryptSecretEnvelope(kind, plain, ref, (dek) => provider.wrapDek(dek, kind, ref));
      } else if (!this.unlockedSealKey) {
        throw problems.badRequest('Set up and unlock the seal vault in Settings before saving trust secrets.');
      } else {
        enc = sealSecret(this.unlockedSealKey, kind, plain);
      }
    }
    await this.db.queryRows(Prisma.sql`SELECT trust_secret_save(${kind}::text, ${enc}::text, ${clear}::boolean) AS j`);
  }
  private async readSecret(kind: 'key_provider' | 'verifiable_credential' | 'excel_signing' | 'vendor_keys'): Promise<string | null> {
    const rows = await this.db.queryRows<{ j: string | null }[]>(
      Prisma.sql`SELECT trust_secret_read(${kind}::text) AS j`).catch(loggedFallback('trust-conditional:trust_secret_read', []));
    const enc = rows[0]?.j;
    if (!enc) return null;
    if (isSecretEnvelope(enc)) {
      const provider = await this.kekProvider();
      const plain = await decryptSecretEnvelope(enc, (env) => provider.unwrapDek(env));
      if (plain === null) throw problems.badRequest('The stored trust secret cannot be opened with the configured KEK; check the KEK provider in Settings.');
      return plain;
    }
    if (isVaultEnvelope(enc)) {
      if (!this.unlockedSealKey) throw problems.badRequest('The seal vault is locked; unlock it in Settings.');
      const plain = openSealedSecret(this.unlockedSealKey, kind, enc);
      if (plain === null) throw problems.badRequest('The stored trust secret cannot be read; wipe and re-enter it.');
      return plain;
    }
    throw problems.badRequest('The stored trust secret was not sealed by the seal vault; wipe and re-enter it.');
  }
  /** Load sealed Excel-signing / vendor public keys from Settings into their
   * consumers. Presence only ever leaves the server. */
  async applySealedActivationKeys(): Promise<void> {
    const excel = await this.readSecret('excel_signing').catch(loggedFallback('trust-conditional:readSecret', null));
    if (excel) {
      try { const v = JSON.parse(excel) as { current?: string; old?: string[] };
        configureExcelSigningKeys({ current: v.current, old: Array.isArray(v.old) ? v.old : [] });
      } catch { configureExcelSigningKeys(undefined); }
    } else configureExcelSigningKeys(undefined);
    const vendor = await this.readSecret('vendor_keys').catch(loggedFallback('trust-conditional:readSecret', null));
    if (vendor) {
      try { const v = JSON.parse(vendor) as { vendor_pem?: string; license_pem?: string };
        configureVendorPublicKeys(v);
      } catch { configureVendorPublicKeys(undefined); }
    } else configureVendorPublicKeys(undefined);
  }

  /** One Outbox only: trust lifecycle events ride automation_event_outbox. */
  private async emitTrust(event: string, subject: Record<string, unknown>, dedupe: string): Promise<void> {
    await this.db.queryRows(Prisma.sql`
      SELECT trust_outbox_emit_json(${event}::text, ${JSON.stringify(subject)}::jsonb, ${dedupe}::text) AS j`);
  }

  // ---- seal vault (package 39): screen passphrase, the one vault ----
  private unlockedSealKey: Buffer | null = null;
  private async sealVaultRecord(): Promise<SealVaultRecord | null> {
    const rows = await this.db.queryRows<{ j: string | null }[]>(
      Prisma.sql`SELECT trust_secret_read('seal_vault'::text) AS j`).catch(loggedFallback('trust-conditional:trust_secret_read', []));
    if (!rows[0]?.j) return null;
    try { return JSON.parse(rows[0].j) as SealVaultRecord; } catch { return null; }
  }
  async sealStatus() {
    const record = await this.sealVaultRecord();
    const mode = await this.sealUnlockMode(record);
    const unlocked = Boolean(this.unlockedSealKey);
    noteSealVaultState({ configured: Boolean(record), unlocked, unlock_mode: mode });
    return { configured: Boolean(record), unlocked,
      fingerprint: record?.fingerprint ?? null,
      unlock_mode: mode,
      // ARC-06 health/alert surface: locked vault is visible, never silent.
      locked_warning: Boolean(record) && !unlocked
        ? (mode === 'passphrase'
          ? 'Seal vault is locked; automation that needs sealed secrets pauses until an admin unlocks it.'
          : 'Seal vault is locked; automatic unlock did not succeed, check the host key / KMS provider.')
        : null,
      file_key_source: this.config.fileEnc.keys.has('vault1') ? 'seal_vault+env'
        : this.config.fileEnc.activeId ? 'env' : 'none' };
  }
  /** ARC-06: restart readiness without claiming live acceptance. Reports
   * whether the next process can auto-unlock from stored material; the live
   * KMS/HSM call, an actual restart, and CI remain named blockers until run. */
  async kmsRestartReadiness() {
    const record = await this.sealVaultRecord();
    const mode = await this.sealUnlockMode(record);
    const blockers: string[] = [];
    if (!record) blockers.push('seal_vault_not_configured');
    if (mode === 'passphrase') blockers.push('passphrase_mode_never_auto_unlocks');
    if (mode === 'host_key' && record && !record.host_wrapped_key) blockers.push('host_wrapped_key_absent');
    if (mode === 'kms' && record && !(record.kms_wrapped_key && record.kms_key_ref && record.kms_credential_host_wrapped)) {
      blockers.push('kms_wrapped_material_incomplete');
    }
    // ARC-12 recovery link: restored envelopes stay unreadable until the
    // out-of-database KEK is present with every wrapped kek_version.
    const kekStatus = (await this.kekProvider()).status();
    const envelopes = await this.secretEnvelopeMetadata();
    const kekBlockers = restoreKekBlockers(kekStatus,
      envelopes as Record<string, { kind: string; provider: string; key_id: string | null; kek_version: number | null } | null>);
    blockers.push(...kekBlockers,
      'live_kms_hsm_acceptance_not_run', 'restart_acceptance_not_run',
      'arc12_signed_restore_drill_not_run', 'ci_exact_head_not_proven_here');
    return {
      configured: Boolean(record), unlock_mode: mode,
      arc12_restore: {
        kek_outside_database_backup: true,
        kek_status: kekStatus, secret_envelopes: envelopes,
        kek_blockers: kekBlockers,
      },
      unlocked_in_this_process: Boolean(this.unlockedSealKey),
      auto_unlock_material_present: Boolean(record) && (
        (mode === 'host_key' && Boolean(record?.host_wrapped_key))
        || (mode === 'kms' && Boolean(record?.kms_wrapped_key && record?.kms_key_ref && record?.kms_credential_host_wrapped))),
      blockers,
    };
  }

  private async sealUnlockMode(record: SealVaultRecord | null): Promise<SealUnlockMode> {
    const v = await this.setting('trust.seal_unlock_mode').catch(loggedFallback('trust-conditional:sealUnlockModeSetting', undefined));
    const raw = typeof v === 'string' ? v : (v as { mode?: unknown } | undefined)?.mode;
    if (raw === 'host_key' || raw === 'kms' || raw === 'passphrase') return raw;
    return record?.unlock_mode ?? 'host_key';
  }
  private hostFileKey(): Buffer | null {
    const id = this.config.fileEnc.activeId;
    return (id && id !== 'vault1' ? this.config.fileEnc.keys.get(id) : undefined)
      ?? [...this.config.fileEnc.keys.entries()].find(([k]) => k !== 'vault1')?.[1] ?? null;
  }
  /** ARC-06: unwrap in onModuleInit for host_key and kms modes in every
   * PROCESS_ROLE; passphrase stays manual by the admin's choice and surfaces
   * locked_warning plus an admin alert instead of failing silently. */
  async autoUnlockSealVault(): Promise<boolean> {
    if (this.unlockedSealKey) return true;
    const record = await this.sealVaultRecord();
    if (!record) { noteSealVaultState({ configured: false, unlocked: false, unlock_mode: 'host_key' }); return false; }
    const mode = await this.sealUnlockMode(record);
    noteSealVaultState({ configured: true, unlocked: false, unlock_mode: mode });
    let sealKey: Buffer | null = null;
    if (mode === 'host_key') {
      const host = this.hostFileKey();
      sealKey = host ? unwrapSealKeyForHost(host, record) : null;
    } else if (mode === 'kms') {
      sealKey = await this.unwrapSealKeyViaKms(record).catch(loggedFallback('trust-conditional:unwrapSealKeyViaKms', null));
    }
    if (!sealKey) {
      await this.emitTrust('trust_seal_vault_locked',
        { unlock_mode: mode, fingerprint: record.fingerprint },
        `trust-seal-locked:${record.fingerprint}:${mode}`).catch(loggedFallback('trust-conditional:sealLockedNotify', undefined));
      return false;
    }
    this.unlockedSealKey = sealKey;
    this.installVaultFileKey(sealKey);
    noteSealVaultState({ configured: true, unlocked: true, unlock_mode: mode });
    await this.applySealedActivationKeys().catch(loggedFallback('trust-conditional:applySealedActivationKeys', undefined));
    return true;
  }
  /** ARC-06 kms unlock: the credential is host-wrapped in the record, the
   * seal key is KMS-wrapped under the seal_unlock purpose; both are needed. */
  private async unwrapSealKeyViaKms(record: SealVaultRecord): Promise<Buffer | null> {
    if (!record.kms_wrapped_key || !record.kms_key_ref) return null;
    const host = this.hostFileKey();
    if (!host) return null;
    const credential = unwrapKmsCredentialForHost(host, record);
    if (!credential) return null;
    const transport = { resolve: resolveWebhookUrl, request: (target: unknown, opts: never) => requestPinnedHttpsBody(target as never, opts) };
    const wrapper = nativeKeyWrapper(transport as never, credential);
    const sealKey = await wrapper.unwrap({
      provider: record.kms_key_ref.provider, keyId: record.kms_key_ref.key_id,
      endpoint: record.kms_key_ref.endpoint, region: record.kms_key_ref.region,
      keyVersion: record.kms_key_ref.key_version,
      wrapped: Buffer.from(record.kms_wrapped_key, 'base64'),
    });
    return verifySealKey(sealKey, record) ? sealKey : null;
  }

  /** ARC-06: while unlocked, (re)wrap the seal key under the seal_unlock KMS
   * key and host-wrap the credential, so the next restart auto-unlocks and a
   * KMS key rotation is picked up by saving the mode again. */
  private async wrapSealKeyViaKms(record: SealVaultRecord): Promise<boolean> {
    if (!this.unlockedSealKey) return false;
    const cfg = normalizeKeyProviderSettings(await this.setting('trust.key_provider'));
    const choice = cfg.by_purpose.seal_unlock;
    if (!choice || choice.provider === 'local' || !choice.key_id || !choice.endpoint) return false;
    const host = this.hostFileKey();
    if (!host) return false;
    const credential = await this.readSecret('key_provider').catch(loggedFallback('trust-conditional:readSecret', null));
    if (!credential) return false;
    const transport = { resolve: resolveWebhookUrl, request: (target: unknown, opts: never) => requestPinnedHttpsBody(target as never, opts) };
    const wrapper = nativeKeyWrapper(transport as never, credential);
    const wrapped = await wrapper.wrap({
      provider: choice.provider, keyId: choice.key_id, endpoint: choice.endpoint,
      region: choice.region, keyVersion: choice.key_version, plain: this.unlockedSealKey,
    });
    record.kms_wrapped_key = wrapped.toString('base64');
    record.kms_key_ref = { provider: choice.provider, key_id: choice.key_id, endpoint: choice.endpoint,
      region: choice.region, key_version: choice.key_version };
    record.kms_credential_host_wrapped = wrapKmsCredentialForHost(host, credential);
    record.unlock_mode = 'kms';
    await this.db.queryRows(Prisma.sql`
      SELECT trust_secret_save('seal_vault'::text, ${JSON.stringify(record)}::text, false) AS j`);
    return true;
  }

  private async notifySealChange(event: string): Promise<void> {
    await this.db.queryRows(Prisma.sql`SELECT pg_notify('trust_seal', ${event}::text) AS j`).catch(loggedFallback('trust-conditional:pg_notify', undefined));
  }
  private installVaultFileKey(sealKey: Buffer): void {
    // ARC-06: vault1 joins the FILE_ENC_KEY base ring; the env active key
    // stays active so pre-upgrade files (k1) keep opening and new files do
    // not depend on a human unlock. Vault-only installs activate vault1.
    (this.config.fileEnc.keys as Map<string, Buffer>).set('vault1', sealKey);
    if (!this.config.fileEnc.activeId) {
      (this.config.fileEnc as { activeId: string }).activeId = 'vault1';
    }
  }
  private removeVaultFileKey(): void {
    // Locking removes vault1 only; env keys are never removed.
    (this.config.fileEnc.keys as Map<string, Buffer>).delete('vault1');
    if (this.config.fileEnc.activeId === 'vault1') {
      const envId = [...this.config.fileEnc.keys.keys()][0] ?? '';
      (this.config.fileEnc as { activeId: string }).activeId = envId;
    }
  }
  /** POST /trust/seal/setup - create the one seal vault. */
  async setupSealVault(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({ passphrase: z.string().min(12).max(500),
      unlock_mode: z.enum(['host_key', 'kms', 'passphrase']).default('host_key'),
      reason: z.string().trim().min(3).max(500) }).strict(), raw);
    if (await this.sealVaultRecord()) {
      throw problems.badRequest('The seal vault already exists; unlock it instead of recreating it.');
    }
    const { record, sealKey } = createSealVault(b.passphrase);
    record.unlock_mode = b.unlock_mode;
    if (b.unlock_mode === 'host_key') {
      const host = this.hostFileKey();
      if (host) record.host_wrapped_key = wrapSealKeyForHost(host, sealKey);
    }
    await this.db.queryRows(Prisma.sql`
      SELECT trust_secret_save('seal_vault'::text, ${JSON.stringify(record)}::text, false) AS j`);
    // ARC-06: the chosen unlock mode is the trust.seal_unlock_mode setting
    // (declared in 999843), so every process reads the same choice.
    await this.writeSetting('trust.seal_unlock_mode', { mode: b.unlock_mode }, b.reason).catch(loggedFallback('trust-conditional:writeSealUnlockMode', undefined));
    this.unlockedSealKey = sealKey;
    this.installVaultFileKey(sealKey);
    noteSealVaultState({ configured: true, unlocked: true, unlock_mode: b.unlock_mode });
    // ARC-06: kms setup must wrap the seal key now, or the next restart stays
    // locked although the admin chose automatic unlock. host_key without a
    // host key likewise cannot auto-unlock; both are reported, never silent.
    let autoUnlockReady = b.unlock_mode === 'passphrase';
    if (b.unlock_mode === 'host_key') autoUnlockReady = Boolean(record.host_wrapped_key);
    if (b.unlock_mode === 'kms') {
      autoUnlockReady = await this.wrapSealKeyViaKms(record).catch(loggedFallback('trust-conditional:wrapSealKeyViaKms', false));
    }
    await this.applySealedActivationKeys();
    await this.emitTrust('trust_seal_vault_created', { fingerprint: record.fingerprint },
      `trust-seal-setup:${record.fingerprint}`);
    await this.notifySealChange('setup');
    return { configured: true, unlocked: true, fingerprint: record.fingerprint, unlock_mode: record.unlock_mode,
      auto_unlock_ready: autoUnlockReady,
      ...(autoUnlockReady ? {} : { locked_warning: 'Automatic unlock is not ready: configure the seal_unlock KMS provider and credential (kms) or the host FILE_ENC_KEY (host_key), then save the unlock mode again; until then a restart stays locked.' }) };
  }
  /** POST /trust/seal/unlock - passphrase in, seal key held in memory only. */
  async unlockSealVault(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({ passphrase: z.string().min(1).max(500) }).strict(), raw);
    const record = await this.sealVaultRecord();
    if (!record) throw problems.badRequest('No seal vault is configured yet; set it up in Settings.');
    const sealKey = unlockSealVault(b.passphrase, record);
    if (!sealKey) throw problems.forbidden('action_forbidden', 'Wrong seal passphrase.');
    this.unlockedSealKey = sealKey;
    this.installVaultFileKey(sealKey);
    noteSealVaultState({ configured: true, unlocked: true, unlock_mode: await this.sealUnlockMode(record) });
    // ARC-06 migration: a vault created before host_key mode gains its host
    // wrap on the next manual unlock, so later restarts auto-unlock.
    if ((await this.sealUnlockMode(record)) === 'host_key' && !record.host_wrapped_key) {
      const host = this.hostFileKey();
      if (host) {
        record.host_wrapped_key = wrapSealKeyForHost(host, sealKey);
        record.unlock_mode = 'host_key';
        await this.db.queryRows(Prisma.sql`
          SELECT trust_secret_save('seal_vault'::text, ${JSON.stringify(record)}::text, false) AS j`).catch(loggedFallback('trust-conditional:trust_secret_save', undefined));
      }
    }
    // ARC-06: a vault in kms mode without a KMS wrap (setup before the
    // provider existed) gains it on this manual unlock, like host_key above.
    if ((await this.sealUnlockMode(record)) === 'kms' && !record.kms_wrapped_key) {
      await this.wrapSealKeyViaKms(record).catch(loggedFallback('trust-conditional:wrapSealKeyViaKms', false));
    }
    await this.applySealedActivationKeys();
    await this.notifySealChange('unlock');
    return { configured: true, unlocked: true, fingerprint: record.fingerprint };
  }
  /** POST /trust/seal/lock - drop the seal key from memory and the file-key ring. */
  async lockSealVault(auth: AuthContext) {
    this.requireAdmin(auth);
    this.removeVaultFileKey();
    this.unlockedSealKey?.fill(0);
    this.unlockedSealKey = null;
    await this.applySealedActivationKeys();
    await this.sealStatus().catch(loggedFallback('trust-conditional:sealStatus', undefined));
    await this.notifySealChange('lock');
    return { configured: Boolean(await this.sealVaultRecord()), unlocked: false };
  }
  /** Wipe one activation secret (the row is deleted), delete its entered activation config and deactivate its slice. */
  async wipeSecret(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({
      kind: z.enum(['key_provider', 'verifiable_credential', 'oauth_service', 'excel_signing', 'vendor_keys']),
      reason: z.string().trim().min(3).max(500),
    }).strict(), raw);
    if (b.kind === 'oauth_service') {
      // Full delete for the OAuth slice: every service client is deleted
      // through the definer door
      // and the entered config resets to the inert defaults, so turning
      // the slice back on resurrects nothing.
      const rows = await this.db.queryRows<{ n: number }[]>(
        Prisma.sql`SELECT trust_oauth_wipe() AS n`);
      await this.writeSetting('trust.oauth_service', { ...SVC_DEFAULTS }, b.reason);
      return { kind: b.kind, wiped: true, deactivated: true, clients_deleted: Number(rows[0]?.n ?? 0) };
    }
    await this.saveSecret(b.kind, null, true);
    if (b.kind === 'excel_signing' || b.kind === 'vendor_keys') {
      await this.applySealedActivationKeys();
      await this.emitTrust('trust_secret_wiped', { kind: b.kind }, `trust-wipe:${b.kind}:${Date.now()}`);
      return { kind: b.kind, wiped: true, deactivated: true };
    }
    if (b.kind === 'key_provider') {
      await this.writeSetting('trust.key_provider', { imposed: false, by_purpose: {} }, b.reason);
    } else {
      await this.writeSetting('trust.verifiable_credential', { external_consumer_enabled: false, issuer_did: '', status_path: '/api/v1/qr-labels/verify' }, b.reason);
    }
    return { kind: b.kind, wiped: true, deactivated: true };
  }
  private async writeSetting(key: string, value: unknown, reason: string) {
    // One write door (architecture item 16): admin_save_setting validates the
    // registry declaration, scope and value, audits and emits the change event.
    await this.db.execute(Prisma.sql`
      SELECT admin_save_setting(${key}::text, 'global'::text, NULL::text, NULL::uuid, NULL::text,
        ${JSON.stringify(value)}::jsonb, ${reason}::text, NULL::int)`);
  }
  /** Issue a VC server-side with the sealed signing key; the QR payload is the credential JSON. */
  async issueVc(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({
      family: z.string().trim().min(1).max(80), ref: z.string().trim().min(1).max(200),
      code: z.string().trim().min(1).max(200),
    }).strict(), raw);
    const cfg = normalizeVcSettings(await this.setting('trust.verifiable_credential'));
    if (!cfg.external_consumer_enabled) throw problems.badRequest('Verifiable credentials are off; test first, then activate in Settings.');
    if (!cfg.issuer_did) throw problems.badRequest('Verifiable credentials need an issuer DID in Settings first.');
    // Routed consumer (item 11, purpose qr_label): an imposed provider signs
    // inside the HSM/KMS and the sealed local key is not even read; a
    // provider failure refuses the issue instead of falling back to local.
    const providerCfg = normalizeKeyProviderSettings(await this.setting('trust.key_provider'));
    const choice = providerCfg.by_purpose.qr_label;
    if (providerCfg.imposed && choice && choice.provider !== 'local') {
      const { body, message } = credentialBody(cfg, { ...b, jti: randomUUID() });
      const r = await this.signForPurpose('qr_label', message, () => {
        throw new KeyProviderUnavailable('Local fallback is refused while a key provider is imposed.');
      }).catch(() => { throw problems.badRequest('The imposed key provider could not sign; the credential was not issued (fail-closed).'); });
      const credential: Credential = { ...body, signature: r.signature.toString('base64url'),
        provider: choice.provider, ...(r.key_version ? { key_version: r.key_version } : {}),
        ...(r.kid ? { kid: r.kid } : {}) };
      return { credential, qr_payload: JSON.stringify(credential) };
    }
    if (providerCfg.imposed) {
      throw problems.badRequest('A key provider is imposed but purpose qr_label is set to local; the credential was not issued (fail-closed).');
    }
    const keyPem = await this.readSecret('verifiable_credential');
    if (!keyPem) throw problems.badRequest('No VC signing key is stored; enter or generate one in Settings first.');
    const credential = issueCredential(cfg, keyPem, { ...b, jti: randomUUID() });
    return { credential, qr_payload: JSON.stringify(credential) };
  }
  /** Verify a presented VC against the stored key's public half (server proof). */
  async verifyVc(raw: unknown) {
    const b = parse(z.object({ credential: z.record(z.string(), z.unknown()) }).strict(), raw);
    const presented = b.credential as unknown as Credential;
    if (presented.provider) {
      // Provider-issued credential: verify inside the provider at the
      // signing key_version, through the rotation overlap, fail-closed.
      let signature: Buffer;
      try { signature = Buffer.from(String(presented.signature ?? ''), 'base64url'); }
      catch { return { integrity: 'invalid' as const, revocation_fresh: false as const, status_path: presented.status_path }; }
      if (signature.length === 0) {
        return { integrity: 'invalid' as const, revocation_fresh: false as const, status_path: presented.status_path };
      }
      const verdict = await this.verifyForPurpose('qr_label', credentialMessage(presented), signature,
        typeof presented.key_version === 'number' ? presented.key_version : null, () => false)
        .catch(() => { throw problems.badRequest('The key provider could not verify; verification stops (fail-closed).'); });
      return { integrity: verdict.valid ? 'valid' as const : 'invalid' as const,
        revocation_fresh: false as const, status_path: presented.status_path };
    }
    const keyPem = await this.readSecret('verifiable_credential');
    if (!keyPem) throw problems.badRequest('No VC signing key is stored.');
    const publicPem = createPublicKey(createPrivateKey(keyPem)).export({ type: 'spki', format: 'pem' }) as string;
    return verifyCredential(b.credential as unknown as Credential, publicPem);
  }
  /**
   * Live VC test before or after activation: issue a probe credential and verify it back,
   * server-side, with the draft DID/key from the screen when given and the stored ones
   * otherwise. The probe never activates the slice and a real issue stays refused while off.
   */
  async testVc(auth: AuthContext, raw?: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({
      issuer_did: z.string().trim().min(1).max(300).optional(),
      vc_signing_key_pem: z.string().trim().min(1).max(8000).optional(),
    }).strict(), raw ?? {});
    const stored = normalizeVcSettings(await this.setting('trust.verifiable_credential'));
    const cfg = { ...stored, external_consumer_enabled: true, issuer_did: b.issuer_did ?? stored.issuer_did };
    if (!cfg.issuer_did) throw problems.badRequest('Enter an issuer DID before testing verifiable credentials.');
    const keyPem = b.vc_signing_key_pem ?? (await this.readSecret('verifiable_credential'));
    if (!keyPem) throw problems.badRequest('No VC signing key is stored; enter or generate one in Settings first.');
    let credential: Credential;
    try { credential = issueCredential(cfg, keyPem, { family: 'trust-test', ref: 'probe', code: 'PROBE', jti: randomUUID() }); }
    catch { throw problems.badRequest('The VC signing key is not a readable private key PEM.'); }
    const publicPem = createPublicKey(createPrivateKey(keyPem)).export({ type: 'spki', format: 'pem' }) as string;
    const verdict = verifyCredential(credential, publicPem);
    return { ok: verdict.integrity === 'valid', integrity: verdict.integrity, issuer: credential.issuer, activated: stored.external_consumer_enabled, tested_at: new Date().toISOString() };
  }
  /** Probe one configured external provider purpose through the pinned SSRF-guarded signer. */
  private async probeKeyProvider(cfg: KeyProviderSettings, purpose: string, secret: string | null) {
    const choice = cfg.by_purpose[purpose];
    if (!choice || choice.provider === 'local') throw problems.badRequest(`Purpose ${purpose} has no external key provider configured to test.`);
    if (!choice.key_id || !choice.endpoint) throw problems.badRequest(`Key provider for ${purpose} needs key_id and endpoint before it can be tested.`);
    const signer = this.externalSigner(secret);
    try {
      const message = Buffer.from(`trust-key-provider-test:${purpose}:${new Date().toISOString()}`, 'utf8');
      const signature = await signer.sign({ provider: choice.provider, keyId: choice.key_id, endpoint: choice.endpoint,
        keyVersion: choice.key_version, algorithm: choice.algorithm, region: choice.region, message });
      const verified = signer.verify
        ? await signer.verify({ provider: choice.provider, keyId: choice.key_id, endpoint: choice.endpoint,
          keyVersion: choice.key_version, algorithm: choice.algorithm, region: choice.region, message, signature })
        : false;
      if (!verified) throw problems.badRequest(`Key provider test for ${purpose} signed but did not verify; signing stays fail-closed.`);
      return { provider: choice.provider, key_version: choice.key_version ?? null, signature_bytes: signature.length,
        verified: true, config_fingerprint: this.keyProviderFingerprint(cfg, purpose) };
    } catch { throw problems.badRequest(`Key provider test failed for ${purpose}; signing stays fail-closed.`); }
  }

  async registerKey(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({
      purpose: z.enum(['report_seal', 'qr_label', 'excel_template', 'vendor_update', 'vendor_license', 'mobile_signing', 'file_encryption', 'context']),
      kid: z.string().trim().min(1).max(128),
      provider: z.enum(['local', 'hsm', 'kms', 'pkcs11', 'aws_kms', 'azure_key_vault', 'gcp_kms', 'vault']).default('local'),
      key_version: z.number().int().min(1).max(1000000).optional(),
      expires_at: z.string().datetime().nullable().optional(),
    }).strict(), raw);
    const rows = await this.db.queryRows<Record<string, unknown>[]>(Prisma.sql`
      INSERT INTO trust_keys (purpose, kid, key_version, provider, expires_at)
      VALUES (${b.purpose}, ${b.kid},
        coalesce(${b.key_version ?? null}::integer,
          (SELECT coalesce(max(key_version), 0) + 1 FROM trust_keys WHERE purpose = ${b.purpose})),
        ${b.provider}, ${b.expires_at ?? null})
      ON CONFLICT (purpose, kid) DO UPDATE SET provider = EXCLUDED.provider, expires_at = EXCLUDED.expires_at,
        key_version = greatest(trust_keys.key_version, EXCLUDED.key_version)
      RETURNING purpose, kid, key_version, status, provider, created_at, expires_at, verify_until`);
    return rows[0];
  }

  /**
   * Rotate one purpose to a new key id (item 11): the new external key is
   * probed live first (fail-closed: a failed probe changes nothing), then one
   * atomic statement moves the active key to verify-only for the overlap and
   * inserts the new active key with key_version = maximum+1. When the
   * provider is imposed, the settings door value follows the rotated
   * key_id/key_version in the same admin act. No secret is returned or logged.
   */
  async rotateKey(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({
      purpose: z.enum(['report_seal', 'qr_label', 'excel_template', 'vendor_update', 'vendor_license', 'mobile_signing', 'file_encryption', 'context']),
      kid: z.string().trim().min(1).max(128),
      provider: z.enum(['local', 'hsm', 'kms', 'pkcs11', 'aws_kms', 'azure_key_vault', 'gcp_kms', 'vault']).optional(),
      key_id: z.string().trim().min(1).max(200).optional(),
      endpoint: z.string().trim().min(1).max(500).optional(),
      key_version: z.number().int().min(1).max(1000000).optional(),
      expires_at: z.string().datetime().nullable().optional(),
      reason: z.string().trim().min(3).max(500),
    }).strict(), raw);
    const stored = normalizeKeyProviderSettings(await this.setting('trust.key_provider'));
    const current = stored.by_purpose[b.purpose];
    const provider = b.provider ?? current?.provider ?? 'local';
    if (stored.imposed && provider === 'local') {
      throw problems.badRequest('A key provider is imposed; rotation to a local key is refused (fail-closed).');
    }
    if (stored.imposed && current && provider !== current.provider) {
      throw problems.badRequest('Rotation keeps the imposed provider kind; change the provider in Settings first.');
    }
    const rotation = normalizeRotationSettings(await this.setting('trust.key_rotation'));
    const verifyUntil = new Date(Date.now() + rotation.overlap_days * 86400000);
    let nextVersion: number | null = null;
    if (provider !== 'local') {
      const draft = { provider, key_id: b.key_id ?? current?.key_id, endpoint: b.endpoint ?? current?.endpoint,
        key_version: (current?.key_version ?? 0) + 1 };
      const byPurpose: KeyProviderSettings['by_purpose'] = {};
      byPurpose[b.purpose] = draft;
      const secret = await this.readSecret('key_provider');
      const probe = await this.probeKeyProvider({ imposed: stored.imposed, by_purpose: byPurpose }, b.purpose, secret);
      nextVersion = probe.key_version;
    }
    const rows = await this.db.queryRows<Record<string, unknown>[]>(Prisma.sql`
      WITH retired AS (
        UPDATE trust_keys SET status = 'verify_only', verify_until = ${verifyUntil}
        WHERE purpose = ${b.purpose} AND status = 'active' AND kid <> ${b.kid}
        RETURNING kid, key_version
      ), inserted AS (
        INSERT INTO trust_keys (purpose, kid, key_version, provider, expires_at)
        VALUES (${b.purpose}, ${b.kid},
          (SELECT coalesce(max(key_version), 0) + 1 FROM trust_keys WHERE purpose = ${b.purpose}),
          ${provider}, ${b.expires_at ?? null})
        ON CONFLICT (purpose, kid) DO UPDATE SET status = 'active', provider = EXCLUDED.provider,
          expires_at = EXCLUDED.expires_at, verify_until = NULL,
          key_version = greatest(trust_keys.key_version, EXCLUDED.key_version)
        RETURNING purpose, kid, key_version, status, provider, created_at, expires_at, verify_until
      )
      SELECT i.*, (SELECT count(*)::integer FROM retired) AS retired_count FROM inserted i`);
    const row = rows[0];
    if (!row) throw problems.badRequest('Key rotation did not produce an active key.');
    if (stored.imposed && provider !== 'local') {
      const byPurpose = { ...stored.by_purpose };
      byPurpose[b.purpose] = { provider, key_id: b.key_id ?? current?.key_id,
        endpoint: b.endpoint ?? current?.endpoint,
        key_version: typeof row.key_version === 'number' ? row.key_version : nextVersion ?? undefined };
      await this.writeSetting('trust.key_provider', { imposed: true, by_purpose: byPurpose }, b.reason);
    }
    return { ...row, rotated: true, verify_until_previous: verifyUntil.toISOString() };
  }

  async revokeKey(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({
      purpose: z.string().trim().min(1).max(80), kid: z.string().trim().min(1).max(128),
      reason: z.string().trim().min(3).max(500), compromised: z.boolean().default(false),
      verify_days: z.number().int().min(0).max(3650).default(0),
    }).strict(), raw);
    const rows = await this.db.queryRows<Record<string, unknown>[]>(Prisma.sql`
      UPDATE trust_keys SET status = ${b.compromised ? 'compromised' : 'revoked'}, revoked_at = now(),
        revoke_reason = ${b.reason},
        verify_until = ${b.compromised || b.verify_days === 0 ? null : new Date(Date.now() + b.verify_days * 86400000)}
      WHERE purpose = ${b.purpose} AND kid = ${b.kid} AND status IN ('active', 'verify_only')
      RETURNING purpose, kid, status, verify_until`);
    if (!rows[0]) throw problems.notFound('No active key with that purpose and id.');
    await this.db.queryRows(Prisma.sql`SELECT notify('passkey_revoked', 'user', ${auth.user.id}::uuid,
      ARRAY[${auth.user.id}::uuid], 'Trust key revoked', ${`${b.purpose}/${b.kid}: ${b.reason}`}, NULL) AS n`).catch(loggedFallback('trust-conditional:revokeNotify', []));
    return rows[0];
  }

  async createOAuthClient(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const cfg = normalizeSvcSettings(await this.setting('trust.oauth_service'));
    if (!cfg.enabled) throw problems.forbidden('action_forbidden', 'The OAuth service API is turned off.');
    this.svcMacMaterial(); // a client created while token signing cannot run would be half-activated
    const b = parse(z.object({
      name: z.string().trim().min(1).max(120),
      scopes: z.array(z.string().trim().min(1).max(80)).min(1).max(50),
      quota_per_minute: z.number().int().min(1).max(100000).optional(),
    }).strict(), raw);
    const { secret, hash } = newClientSecret();
    const rows = await this.db.queryRows<{ id: string }[]>(Prisma.sql`
      INSERT INTO oauth_service_clients (name, secret_hash, scopes, quota_per_minute, created_by)
      VALUES (${b.name}, ${hash}, ${b.scopes}::text[], ${b.quota_per_minute ?? cfg.default_quota_per_minute}, ${auth.user.id}::uuid)
      RETURNING id::text AS id`);
    return { client_id: rows[0]!.id, client_secret: secret, scopes: b.scopes, note: 'Shown once; only its hash is stored.' };
  }

  /** OAuth client-credentials grant: scoped, short-lived, refused while the slice is off. */
  async oauthToken(raw: unknown) {
    const cfg = normalizeSvcSettings(await this.setting('trust.oauth_service'));
    const b = parse(z.object({
      grant_type: z.literal('client_credentials'), client_id: z.string().uuid(),
      client_secret: z.string().min(1).max(500), scope: z.string().trim().min(1).max(80),
    }).strict(), raw);
    // secret_hash is never read by the app role: the definer function compares
    // the hash of the presented secret where the stored hash lives and answers
    // the client facts with secret_ok only.
    const rows = await this.db.queryRows<{ id: string; scopes: string[]; quota_per_minute: number; revoked_at: Date | null; secret_ok: boolean }[]>(Prisma.sql`
      SELECT id::text AS id, scopes, quota_per_minute, revoked_at, secret_ok
      FROM trust_oauth_client_verify(${b.client_id}::uuid, ${hashSecret(b.client_secret)})`).catch(loggedFallback('trust-conditional:trust_oauth_client_verify', []));
    const c = rows[0];
    const verdict = checkVerifiedSvcClient(cfg,
      c ? { id: c.id, scopes: c.scopes, quota_per_minute: c.quota_per_minute, revoked_at: c.revoked_at?.toISOString() ?? null, secret_ok: c.secret_ok } : null,
      b.scope);
    if (!verdict.ok) throw problems.forbidden('action_forbidden', `OAuth grant refused: ${verdict.reason}.`);
    const wait = this.svcQuota.hit(b.client_id, c!.quota_per_minute);
    if (wait > 0) throw problems.forbidden('action_forbidden', `OAuth grant refused: quota_exceeded, retry in ${wait} seconds.`);
    return { access_token: issueSvcAssertion(this.svcMacMaterial(), b.client_id, b.scope, verdict.expires_in),
      token_type: 'Bearer', scope: b.scope, expires_in: verdict.expires_in, client_id: b.client_id };
  }

  /** Revoke one OAuth service client (the delete door for the slice): its secret stops granting at once. */
  async revokeOAuthClient(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({
      client_id: z.string().uuid(), reason: z.string().trim().min(3).max(500),
    }).strict(), raw);
    const rows = await this.db.queryRows<{ id: string }[]>(Prisma.sql`
      UPDATE oauth_service_clients SET revoked_at = now()
      WHERE id = ${b.client_id}::uuid AND revoked_at IS NULL RETURNING id::text AS id`);
    if (!rows[0]) throw problems.notFound('No active OAuth client with that id.');
    return { client_id: b.client_id, revoked: true, reason: b.reason };
  }

  async revokeDevice(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({
      device_id: z.string().trim().min(1).max(128), user_id: z.string().uuid().optional(),
      reason: z.string().trim().min(3).max(500),
    }).strict(), raw);
    await this.db.execute(Prisma.sql`
      INSERT INTO mobile_device_revocations (device_id, user_id, reason)
      VALUES (${b.device_id}, ${b.user_id ?? auth.user.id}::uuid, ${b.reason})
      ON CONFLICT (device_id) DO UPDATE SET reason = ${b.reason}, revoked_at = now()`);
    return { device_id: b.device_id, revoked: true, wipe: 'required_on_next_contact' };
  }

  /**
   * The one settings write door behind Settings > Security > Trust: the admin enters data and
   * activates; each slice is normalized by its own rule and stored in the settings table with the
   * reason. Enabling a slice without its required data is refused here, never half-activated.
   */
  async saveSettings(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({
      reason: z.string().trim().min(3).max(500),
      key_rotation: z.unknown().optional(),
      seal_unlock_mode: z.enum(['host_key', 'kms', 'passphrase']).optional(),
      kek_provider: z.unknown().optional(),
      key_provider: z.unknown().optional(),
      verifiable_credential: z.unknown().optional(),
      oauth_service: z.unknown().optional(),
      key_provider_secret: z.string().trim().min(1).max(4000).optional(),
      clear_key_provider_secret: z.boolean().optional(),
      vc_signing_key_pem: z.string().trim().min(1).max(8000).optional(),
      vc_generate_key: z.boolean().optional(),
      excel_signing_key: z.string().trim().min(16).max(500).optional(),
      excel_signing_old_keys: z.array(z.string().trim().min(16).max(500)).max(20).optional(),
      vendor_public_key_pem: z.string().trim().min(1).max(8000).optional(),
      license_public_key_pem: z.string().trim().min(1).max(8000).optional(),
      clear_vc_secret: z.boolean().optional(),
    }).strict(), raw);
    const writes: [string, unknown][] = [];
    if (b.key_rotation !== undefined) writes.push(['trust.key_rotation', normalizeRotationSettings(b.key_rotation)]);
    if (b.kek_provider !== undefined) writes.push(['trust.kek_provider', normalizeKekSettings(b.kek_provider)]);
    if (b.seal_unlock_mode !== undefined) {
      // ARC-06: changing the unlock mode after setup. Switching to host_key
      // while unlocked adds the host wrap so later restarts auto-unlock;
      // switching away keeps the wrap but no process uses it.
      writes.push(['trust.seal_unlock_mode', { mode: b.seal_unlock_mode }]);
      const record = await this.sealVaultRecord();
      if (record && b.seal_unlock_mode === 'host_key' && this.unlockedSealKey && !record.host_wrapped_key) {
        const host = this.hostFileKey();
        if (host) {
          record.host_wrapped_key = wrapSealKeyForHost(host, this.unlockedSealKey);
          record.unlock_mode = 'host_key';
          await this.db.queryRows(Prisma.sql`
            SELECT trust_secret_save('seal_vault'::text, ${JSON.stringify(record)}::text, false) AS j`).catch(loggedFallback('trust-conditional:trust_secret_save', undefined));
        }
      }
      if (record && b.seal_unlock_mode === 'kms' && this.unlockedSealKey) {
        const wrapped = await this.wrapSealKeyViaKms(record).catch(loggedFallback('trust-conditional:wrapSealKeyViaKms', false));
        if (!wrapped) {
          throw problems.badRequest('KMS unlock needs a seal_unlock key provider (aws_kms, azure_key_vault, gcp_kms or vault) with key_id, endpoint and the stored credential, plus the host key; the mode was not changed.');
        }
      }
      if (record) record.unlock_mode = b.seal_unlock_mode;
      noteSealVaultState({ configured: Boolean(record), unlocked: Boolean(this.unlockedSealKey), unlock_mode: b.seal_unlock_mode });
    }
    // Activation gate (test before activation, enforced): imposing the provider or enabling
    // VC runs the live probe with the entered-or-stored secret/key first and refuses the
    // whole save when it fails, so a slice is never half-activated. Clearing a secret while
    // its slice stays active deactivates that slice in the same save.
    if (b.clear_key_provider_secret && b.key_provider_secret !== undefined) {
      throw problems.badRequest('Clearing the key provider secret and entering a new one in the same save is refused; do one or the other.');
    }
    if (b.clear_vc_secret && (b.vc_signing_key_pem !== undefined || b.vc_generate_key)) {
      throw problems.badRequest('Clearing the VC signing key and entering or generating a new one in the same save is refused; do one or the other.');
    }
    const storedProvider = normalizeKeyProviderSettings(await this.setting('trust.key_provider'));
    const providerCfg = b.key_provider !== undefined ? normalizeKeyProviderSettings(b.key_provider) : storedProvider;
    // Clearing the secret deactivates the slice in the same save even when
    // the same save also carries an imposed config: never imposed without
    // the secret the probe just used.
    if (b.clear_key_provider_secret) providerCfg.imposed = false;
    for (const [purpose, c] of Object.entries(providerCfg.by_purpose)) {
      // seal_unlock is the ARC-06 wrap/unwrap purpose, not a signing purpose.
      if (c.provider !== 'local' && purpose !== 'seal_unlock') this.assertSigningPurpose(purpose);
    }
    if (providerCfg.imposed && (b.key_provider !== undefined || b.key_provider_secret !== undefined)) {
      const purposes = Object.entries(providerCfg.by_purpose).filter(([purpose, c]) => c.provider !== 'local' && purpose !== 'seal_unlock');
      if (purposes.length === 0) throw problems.badRequest('Imposing a key provider needs at least one purpose set to hsm, kms or pkcs11.');
      for (const [purpose, c] of purposes) {
        if (!c.key_id || !c.endpoint) {
          throw problems.badRequest(`Key provider for ${purpose} needs key_id and endpoint before it can be imposed.`);
        }
      }
      const secret = b.key_provider_secret ?? (await this.readSecret('key_provider'));
      for (const [purpose] of purposes) await this.probeKeyProvider(providerCfg, purpose, secret);
    }
    if (b.key_provider !== undefined || b.clear_key_provider_secret) {
      writes.push(['trust.key_provider', providerCfg]);
    }
    const storedVc = normalizeVcSettings(await this.setting('trust.verifiable_credential'));
    const vcCfg = b.verifiable_credential !== undefined ? normalizeVcSettings(b.verifiable_credential) : storedVc;
    if (b.clear_vc_secret) vcCfg.external_consumer_enabled = false;
    let generatedVcKey: string | null = null;
    if (b.vc_generate_key) {
      generatedVcKey = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    }
    // The live probe runs on every save, enabled or not, with the entered,
    // generated or stored key when there is one and a throwaway server-side
    // key when there is none: no user-entered flag or presence value decides
    // whether the security check runs, so a key saved while disabled is
    // proven before it can ever be enabled and clearing stays possible.
    if (vcCfg.external_consumer_enabled && !vcCfg.issuer_did) throw problems.badRequest('Verifiable credentials need an issuer DID before activation.');
    const keyPem = generatedVcKey ?? b.vc_signing_key_pem
      ?? (b.clear_vc_secret ? null : await this.readSecret('verifiable_credential'));
    if (vcCfg.external_consumer_enabled && !keyPem) throw problems.badRequest('Verifiable credentials need a signing key entered or generated before activation.');
    const probeKeyPem = keyPem
      ?? (generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string);
    const probeCfg = { ...vcCfg, external_consumer_enabled: true,
      issuer_did: vcCfg.issuer_did || 'did:trust:probe' };
    try {
      const probe = issueCredential(probeCfg, probeKeyPem, { family: 'trust-test', ref: 'probe', code: 'PROBE', jti: randomUUID() });
      const publicPem = createPublicKey(createPrivateKey(probeKeyPem)).export({ type: 'spki', format: 'pem' }) as string;
      if (verifyCredential(probe, publicPem).integrity !== 'valid') throw new Error('probe verify failed');
    } catch { throw problems.badRequest('The VC signing key is not a readable private key PEM.'); }
    if (b.verifiable_credential !== undefined || b.clear_vc_secret) {
      writes.push(['trust.verifiable_credential', vcCfg]);
    }
    // The OAuth slice is always written from its normalized value: the
    // admin-entered value when given, otherwise the stored value read back
    // strictly (a failed read refuses the save instead of resetting the
    // slice). No user-supplied presence flag decides a security setting.
    const svcCfg = normalizeSvcSettings(b.oauth_service ?? (await this.db.queryRows<{ v: unknown }[]>(
      Prisma.sql`SELECT value AS v FROM settings WHERE key = 'trust.oauth_service'`))[0]?.v);
    // Activation gate: every save re-runs the live signing probe, so no
    // user-entered flag or presence value decides whether the security
    // check runs. The save is refused when token signing cannot actually
    // run (for example the seal vault is locked) and the
    // slice is enabled, so it is never enabled half-activated; disabling
    // the slice is never blocked by a broken signing setup.
    try { this.probeSvc(svcCfg); }
    catch (e) { if (svcCfg.enabled) throw e; }
    writes.push(['trust.oauth_service', svcCfg]);
    if (b.key_provider_secret !== undefined || b.clear_key_provider_secret) {
      await this.saveSecret('key_provider', b.key_provider_secret ?? null, b.clear_key_provider_secret === true);
    }
    if (generatedVcKey) {
      await this.saveSecret('verifiable_credential', generatedVcKey, false);
    } else if (b.vc_signing_key_pem !== undefined || b.clear_vc_secret) {
      if (b.vc_signing_key_pem) {
        try { createPrivateKey(b.vc_signing_key_pem); }
        catch { throw problems.badRequest('The VC signing key is not a readable private key PEM.'); }
      }
      await this.saveSecret('verifiable_credential', b.vc_signing_key_pem ?? null, b.clear_vc_secret === true);
    }
    if (b.excel_signing_key !== undefined || b.excel_signing_old_keys !== undefined) {
      const prev = await this.readSecret('excel_signing').catch(loggedFallback('trust-conditional:readSecret', null));
      let old: string[];
      try { old = prev ? ((JSON.parse(prev) as { old?: string[] }).old ?? []) : []; } catch { old = []; }
      await this.saveSecret('excel_signing', JSON.stringify({
        current: b.excel_signing_key, old: b.excel_signing_old_keys ?? old }), false);
    }
    if (b.vendor_public_key_pem !== undefined || b.license_public_key_pem !== undefined) {
      for (const pem of [b.vendor_public_key_pem, b.license_public_key_pem]) {
        if (pem !== undefined && !pem.includes('BEGIN PUBLIC KEY')) {
          throw problems.badRequest('Vendor/licence public key must be a PEM public key.');
        }
      }
      const prev = await this.readSecret('vendor_keys').catch(loggedFallback('trust-conditional:readSecret', null));
      let cur: { vendor_pem?: string; license_pem?: string } = {};
      try { cur = prev ? JSON.parse(prev) as typeof cur : {}; } catch { cur = {}; }
      await this.saveSecret('vendor_keys', JSON.stringify({
        vendor_pem: b.vendor_public_key_pem ?? cur.vendor_pem,
        license_pem: b.license_public_key_pem ?? cur.license_pem }), false);
    }
    await this.applySealedActivationKeys();
    await this.emitTrust('trust_settings_saved',
      { key_provider_imposed: providerCfg.imposed, vc_enabled: vcCfg.external_consumer_enabled },
      `trust-settings:${Date.now()}`);
    if (b.key_rotation === undefined && b.key_provider === undefined && b.verifiable_credential === undefined && b.oauth_service === undefined && b.key_provider_secret === undefined && !b.clear_key_provider_secret
      && b.vc_signing_key_pem === undefined && !b.vc_generate_key && !b.clear_vc_secret
      && b.excel_signing_key === undefined && b.excel_signing_old_keys === undefined
      && b.vendor_public_key_pem === undefined && b.license_public_key_pem === undefined && b.seal_unlock_mode === undefined) {
      throw problems.badRequest('No trust setting was given.');
    }
    for (const [key, value] of writes) {
      await this.writeSetting(key, value, b.reason);
    }
    if (b.seal_unlock_mode !== undefined) await this.notifySealChange('mode');
    return this.status();
  }

  /**
   * Live test of the external signer for one purpose, before or after imposing it: the draft
   * provider/key_id/endpoint/secret from the screen when given, the stored ones otherwise.
   * Testing never imposes the provider, and a local signer is never probed as an external one.
   */
  async testKeyProvider(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({
      purpose: z.enum(['report_seal', 'qr_label', 'excel_template', 'vendor_update', 'vendor_license', 'mobile_signing', 'file_encryption', 'context']),
      provider: z.enum(['hsm', 'kms', 'pkcs11', 'aws_kms', 'azure_key_vault', 'gcp_kms', 'vault']).optional(),
      key_id: z.string().trim().min(1).max(200).optional(),
      endpoint: z.string().trim().min(1).max(500).optional(),
      key_version: z.number().int().min(1).max(1000000).optional(),
      algorithm: z.string().trim().regex(/^[A-Za-z0-9_.-]{1,80}$/).optional(),
      region: z.string().trim().regex(/^[a-z]{2}-[a-z]+-\d$/).optional(),
      key_provider_secret: z.string().trim().min(1).max(4000).optional(),
    }).strict(), raw);
    this.assertSigningPurpose(b.purpose);
    const stored = normalizeKeyProviderSettings(await this.setting('trust.key_provider'));
    const draft = b.provider || b.key_id || b.endpoint || b.key_version || b.algorithm || b.region
      ? { provider: b.provider ?? stored.by_purpose[b.purpose]?.provider ?? 'kms',
          key_id: b.key_id ?? stored.by_purpose[b.purpose]?.key_id,
          endpoint: b.endpoint ?? stored.by_purpose[b.purpose]?.endpoint,
          key_version: b.key_version ?? stored.by_purpose[b.purpose]?.key_version,
          algorithm: b.algorithm ?? stored.by_purpose[b.purpose]?.algorithm,
          region: b.region ?? stored.by_purpose[b.purpose]?.region }
      : stored.by_purpose[b.purpose];
    if (!draft || draft.provider === 'local') {
      throw problems.badRequest(`Purpose ${b.purpose} has no external key provider configured to test.`);
    }
    // The purpose is a fixed enum; write it under its literal key, never
    // under a caller-supplied property name.
    const byPurpose: KeyProviderSettings['by_purpose'] = {};
    switch (b.purpose) {
      case 'report_seal': byPurpose.report_seal = draft; break;
      case 'qr_label': byPurpose.qr_label = draft; break;
      case 'excel_template': byPurpose.excel_template = draft; break;
      case 'vendor_update': byPurpose.vendor_update = draft; break;
      case 'vendor_license': byPurpose.vendor_license = draft; break;
      case 'mobile_signing': byPurpose.mobile_signing = draft; break;
      case 'file_encryption': byPurpose.file_encryption = draft; break;
      case 'context': byPurpose.context = draft; break;
    }
    const cfg: KeyProviderSettings = { imposed: stored.imposed, by_purpose: byPurpose };
    const secret = b.key_provider_secret ?? (await this.readSecret('key_provider'));
    const r = await this.probeKeyProvider(cfg, b.purpose, secret);
    return { purpose: b.purpose, provider: r.provider, key_version: r.key_version, signature_bytes: r.signature_bytes,
      verified: r.verified, config_fingerprint: r.config_fingerprint,
      imposed: stored.imposed, tested_at: new Date().toISOString() };
  }

  /** HKDF-derived MAC material for OAuth access tokens, from the unlocked seal vault key. */
  private svcMacMaterial(): Buffer {
    if (!this.unlockedSealKey) {
      throw problems.badRequest('The seal vault is locked; unlock it in Settings before OAuth tokens can be signed.');
    }
    return Buffer.from(hkdfSync('sha256', this.unlockedSealKey, 'trust:oauth-token', 'hmac-sha256-v1', 32));
  }

  /** Live OAuth signing probe: issue a probe access token and verify it back, server-side. */
  private probeSvc(cfg: { token_ttl_seconds: number }) {
    const macMaterial = this.svcMacMaterial();
    const probe = issueSvcAssertion(macMaterial, 'trust-oauth-test', 'trust:test', cfg.token_ttl_seconds);
    const claims = verifySvcAssertion(macMaterial, probe);
    if (!claims || claims.scope !== 'trust:test') {
      throw problems.badRequest('OAuth token signing test failed; the slice was not activated.');
    }
    return claims;
  }

  /**
   * Live OAuth test before or after activation: the draft ttl/quota from
   * the screen when given, the stored ones otherwise. Testing never
   * enables the slice and creates no client.
   */
  async testOAuth(auth: AuthContext, raw?: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({
      token_ttl_seconds: z.number().int().min(60).max(86400).optional(),
      default_quota_per_minute: z.number().int().min(1).max(100000).optional(),
    }).strict(), raw ?? {});
    const stored = normalizeSvcSettings(await this.setting('trust.oauth_service'));
    const cfg = normalizeSvcSettings({ ...stored, ...b });
    const claims = this.probeSvc(cfg);
    return { ok: true, scope: claims.scope, token_ttl_seconds: cfg.token_ttl_seconds,
      default_quota_per_minute: cfg.default_quota_per_minute,
      enabled: stored.enabled, tested_at: new Date().toISOString() };
  }

  async deviceWipeReport(raw: unknown) {
    const b = parse(z.object({
      device_id: z.string().trim().min(1).max(128),
      wiped_entries: z.number().int().min(0), wiped_actions: z.number().int().min(0),
    }).strict(), raw);
    const rows = await this.db.queryRows<{ device_id: string }[]>(Prisma.sql`
      UPDATE mobile_device_revocations SET wipe_reported_at = now(),
        wiped_entries = ${b.wiped_entries}, wiped_actions = ${b.wiped_actions}
      WHERE device_id = ${b.device_id} RETURNING device_id`);
    if (!rows[0]) throw problems.notFound('That device is not revoked.');
    return { device_id: b.device_id, wipe_recorded: true };
  }
}
