import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseAllowlistEntry, resolveWebhookUrl } from '../integrations/pinned-https';
import { privateDestinationHostsForKind, privateDestinationReadiness, privateDestinationRows, privateDestinationTransport, type PrivateDestinationRow } from '../integrations/private-destinations';
import { setPrivateMailHosts } from '../common/host-allowlist';
import { problems } from '../common/problem';
import { makeVault } from '../integrations/framework/secret-vault';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbDoorService } from '../platform/db-door';
import { SettingsEngineService } from '../platform/settings-engine.service';

const KEY = 'security.private_destinations';
export const PRIVATE_DESTINATION_KINDS = [
  'erp', 'jira', 'itsm', 'integration', 'oidc', 'ai', 'otel', 'mail', 'storage',
  // INT-04: LiveKit / OSS-NMS / SFTP rows are valid now so an admin can stage
  // the destination before those carriers merge; no caller opens them yet.
  'livekit', 'oss', 'sftp', 'smpp', 'sip', 'siem', 'custom_channel', 'inbound',
] as const;

interface RowIn extends PrivateDestinationRow { mtls_key?: string; has_mtls_key?: boolean }

/**
 * INT-04 Settings > Security "Private destinations": the admin rows that open
 * exactly one on-premise host/CIDR (optional port, connector kinds, CA, mTLS,
 * owner, expiry) through the pinned transport. The mTLS private key is sealed
 * into mtls_key_enc on save and never returned; metadata/link-local stay
 * refused in pinned-https under every row. Writes go through the one
 * settings-engine door (reason + step-up from the registry audit policy).
 */
@Injectable()
export class PrivateDestinationsService {
  constructor(
    private readonly dbDoor: DbDoorService,
    private readonly access: AccessService,
    private readonly settingsEngine: SettingsEngineService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Boot: install stored kind-'mail' hosts into the mail allowlist. */
  async onModuleInit(): Promise<void> {
    const rows = await this.stored().catch(() => [] as PrivateDestinationRow[]);
    setPrivateMailHosts(privateDestinationHostsForKind({ rows }, 'mail'));
  }

  private async stored(): Promise<PrivateDestinationRow[]> {
    const rows = await this.dbDoor.clientRows<{ value: unknown }>(
      Prisma.sql`SELECT value FROM settings WHERE key = ${KEY}`)
      .catch(() => [] as { value: unknown }[]);
    return privateDestinationRows(rows[0]?.value);
  }

  async list(auth: AuthContext) {
    await this.access.requireAdmin('settings', 'view');
    void auth;
    const rows = await this.stored();
    return {
      kinds: PRIVATE_DESTINATION_KINDS,
      rows: rows.map(({ mtls_key_enc, ...r }) => ({ ...r, has_mtls_key: !!mtls_key_enc })),
      readiness: privateDestinationReadiness({ rows }, PRIVATE_DESTINATION_KINDS),
    };
  }

  async save(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = (raw ?? {}) as { rows?: unknown; reason?: unknown };
    if (!Array.isArray(b.rows) || typeof b.reason !== 'string' || b.reason.trim().length < 3) {
      throw problems.validation([{ path: '/rows', code: 'invalid', message: 'Rows and a reason are required.' }]);
    }
    const existing = await this.stored();
    const rows: PrivateDestinationRow[] = b.rows.map((r, i) => this.checkedRow(r as RowIn, i, existing));
    await this.settingsEngine.save(auth, { key: KEY, scope: 'global', value: { rows }, reason: b.reason }, undefined);
    // CON-08: kind-'mail' rows are the mail host allowlist now.
    setPrivateMailHosts(privateDestinationHostsForKind({ rows }, 'mail'));
    return this.list(auth);
  }

  private checkedRow(r: RowIn, i: number, existing: PrivateDestinationRow[]): PrivateDestinationRow {
    const bad = (message: string) => problems.validation([{ path: `/rows/${i}`, code: 'invalid', message }]);
    if (!r || typeof r.host !== 'string' || !parseAllowlistEntry(r.host.trim())) throw bad('A host, IP or CIDR is required.');
    const host = r.host.trim().toLowerCase();
    if (host === '169.254.169.254' || host.startsWith('169.254.')) throw bad('Metadata/link-local destinations are always refused.');
    if (r.port !== undefined && (!Number.isInteger(r.port) || r.port < 1 || r.port > 65535)) throw bad('Port must be 1-65535.');
    const kinds = (r.kinds ?? []).map((k) => String(k).trim().toLowerCase()).filter(Boolean);
    if (kinds.some((k) => !(PRIVATE_DESTINATION_KINDS as readonly string[]).includes(k))) {
      throw bad(`Kinds must be among: ${PRIVATE_DESTINATION_KINDS.join(', ')}.`);
    }
    if (r.expires_at && Number.isNaN(Date.parse(r.expires_at))) throw bad('Expiry must be a date.');
    const kept = existing.find((e) => e.host.toLowerCase() === host && e.port === r.port
      && JSON.stringify(e.kinds ?? []) === JSON.stringify(kinds));
    const mtlsKeyEnc = r.mtls_key
      ? makeVault(this.config.fileEnc).encrypt('security.private_destination_mtls', r.mtls_key)
      : (r.has_mtls_key ? kept?.mtls_key_enc : undefined);
    return {
      host,
      ...(r.port !== undefined ? { port: r.port } : {}),
      ...(kinds.length ? { kinds } : {}),
      ...(r.ca_pem ? { ca_pem: r.ca_pem } : {}),
      ...(r.mtls_cert_pem ? { mtls_cert_pem: r.mtls_cert_pem } : {}),
      ...(mtlsKeyEnc ? { mtls_key_enc: mtlsKeyEnc } : {}),
      ...(r.owner ? { owner: String(r.owner).slice(0, 120) } : {}),
      ...(r.expires_at ? { expires_at: r.expires_at } : {}),
    };
  }

  /** Test one destination through the pinned transport; words only, no address. */
  async test(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('settings', 'view');
    void auth;
    const b = (raw ?? {}) as { url?: unknown; kind?: unknown };
    const url = typeof b.url === 'string' ? b.url : '';
    const kind = typeof b.kind === 'string' && b.kind ? b.kind : 'integration';
    const rows = await this.stored();
    const transport = privateDestinationTransport({ rows }, url, kind, new Date(),
      (enc) => { try { return makeVault(this.config.fileEnc).decrypt('security.private_destination_mtls', enc); } catch { return null; } });
    const resolved = await resolveWebhookUrl(url, transport);
    return 'error' in resolved
      ? { ok: false, detail: resolved.error, private_row_matched: !!transport }
      : { ok: true, detail: 'reachable address accepted by the pinned transport', private_row_matched: !!transport };
  }
}
