import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { unifiedScheduler } from '../jobs/unified-scheduler';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { SyslogService } from '../auth/syslog.service';
import { DbService } from '../db/db.service';
import { JobRunsService } from '../jobs/job-runs.service';
import { ActivationService } from '../settings/activation.service';
import { trustAnchors } from '../common/trust-anchors';
import {
  assessUpdateDescriptor,
  buildIntegrityAlert,
  CodeIntegritySettings,
  IntegrityAlertSettings,
  IntegrityFinding,
  parseCodeIntegritySettings,
  parseIntegrityAlertSettings,
  readManifest,
  verifyIntegrity,
} from './code-integrity';

/**
 * Start-up + interval code-integrity verification and the immediate alert on tampering or an
 * unsigned update attempt. Settings live in the central registry keys security.code_integrity and
 * security.integrity_alerts (migration 9656, bilingual, admin-edited in Settings > Registry);
 * alerts go through the central notifications door integrity_record_alert (audit row + notify()
 * to the configured recipients/channels, throttled in the database). Strict mode refuses to start
 * when findings exist. A missing manifest before packaging has generated one is a warning only
 * (strict mode treats it as a finding), so a fresh source install is never bricked by default.
 */
@Injectable()
export class CodeIntegrityService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('CodeIntegrity');
  private lastRunAt = 0;
  private running = false;

  constructor(
    private readonly db: DbService,
    private readonly runs: JobRunsService,
    private readonly syslog: SyslogService,
    private readonly activation: ActivationService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const settings = await this.settings().catch(() => null);
    if (settings?.integrity.enabled) {
      const findings = await this.runCheck('startup');
      if (settings.integrity.strict_mode && findings.length > 0) {
        throw new Error(
          `Code integrity strict mode: ${findings.length} finding(s) against the signed manifest; refusing to start. ` +
            'Restore the signed package or regenerate the manifest at packaging.',
        );
      }
    }
    // One-minute tick; the configured interval decides when a check is due, so an admin change
    // applies without a restart.
    unifiedScheduler.register('code_integrity', 60_000, () => this.tick());
  }

  onModuleDestroy(): void {
    unifiedScheduler.unregister('code_integrity');
  }

  private async tick(): Promise<void> {
    try {
      const { integrity } = await this.settings();
      if (!integrity.enabled) return;
      if (Date.now() - this.lastRunAt >= integrity.check_interval_minutes * 60_000) await this.runCheck('interval');
    } catch (e) {
      this.log.warn(`integrity tick failed: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
    }
  }

  private async settings(): Promise<{ integrity: CodeIntegritySettings; alerts: IntegrityAlertSettings }> {
    const rows = await this.db.client.$queryRaw<{ a: unknown; b: unknown }[]>`
      SELECT calc_setting('security.code_integrity', '{}'::jsonb) AS a,
             calc_setting('security.integrity_alerts', '{}'::jsonb) AS b`;
    const rawIntegrity = (rows[0]?.a ?? {}) as { public_key_pem?: string; update_descriptor_path?: string };
    return {
      integrity: { ...parseCodeIntegritySettings(rows[0]?.a),
        public_key_pem: rawIntegrity.public_key_pem,
        update_descriptor_path: rawIntegrity.update_descriptor_path } as CodeIntegritySettings,
      alerts: parseIntegrityAlertSettings(rows[0]?.b),
    };
  }

  /** The installed code root: setting, then the operator trust-anchor override, then the first ancestor holding pmis/tools/install. */
  private codeRoot(settings: CodeIntegritySettings): string {
    if (settings.code_root) return resolve(settings.code_root);
    const override = trustAnchors().codeRoot;
    if (override) return resolve(override);
    let dir = resolve(process.cwd());
    for (let i = 0; i < 8; i++) {
      if (existsSync(join(dir, 'pmis', 'tools', 'install'))) return dir;
      if (existsSync(join(dir, 'tools', 'install')) && existsSync(join(dir, 'apps', 'api'))) return dirname(dir);
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    return resolve(process.cwd());
  }

  /** The vendor key entered on screen: security.code_integrity.public_key_pem
   * (Registry screen) or the sealed license.vendor_key from Settings >
   * Activation, unsealed by ActivationService. No server file, no embedded
   * placeholder and no environment key. */
  private async publicKey(settings: CodeIntegritySettings): Promise<string | null> {
    const pem = (settings as CodeIntegritySettings & { public_key_pem?: string }).public_key_pem;
    if (pem && pem.includes('BEGIN PUBLIC KEY')) return pem;
    try {
      return await this.activation.vendorKeyPem();
    } catch {
      return null;
    }
  }

  /**
   * One verification pass (start-up, interval, or an update attempt). Returns the findings;
   * tampering and unsigned updates are logged, audited and alerted immediately (throttled).
   */
  async runCheck(reason: 'startup' | 'interval' | 'update'): Promise<IntegrityFinding[]> {
    if (this.running) return [];
    this.running = true;
    this.lastRunAt = Date.now();
    try {
      const { integrity, alerts } = await this.settings();
      if (!integrity.enabled) return [];
      const root = this.codeRoot(integrity);
      const manifestPath =
        integrity.manifest_path || trustAnchors().integrityManifestPath || join(root, 'pmis', 'integrity-manifest.json');
      const manifest = readManifest(manifestPath);
      const publicKey = await this.publicKey(integrity);
      const findings = verifyIntegrity(root, manifest, publicKey, integrity.exclusions);
      // An update descriptor left by an update attempt must carry the vendor signature.
      const descriptorPath = trustAnchors().updateDescriptorPath ||
        (integrity as CodeIntegritySettings & { update_descriptor_path?: string }).update_descriptor_path ||
        join(root, 'pmis', 'update-descriptor.json');
      if (descriptorPath && existsSync(descriptorPath)) {
        let descriptor: { signature?: string; payload?: string } | null = null;
        try {
          descriptor = JSON.parse(readFileSync(descriptorPath, 'utf8')) as { signature?: string; payload?: string };
        } catch {
          descriptor = null;
        }
        findings.push(...assessUpdateDescriptor(descriptor, publicKey));
      }
      const unsignedUpdate = findings.filter((f) => f.kind === 'unsigned_update');
      const tamper = findings.filter((f) => f.kind !== 'unsigned_update');
      const onlyMissingManifest = tamper.length === 1 && tamper[0]?.kind === 'manifest_missing';
      if (onlyMissingManifest && !integrity.strict_mode) {
        this.log.warn(`no signed integrity manifest at ${manifestPath} yet (generated at packaging); skipping tamper alert`);
      } else if (tamper.length > 0) {
        await this.alert('code_tamper', tamper, alerts, reason);
      }
      if (unsignedUpdate.length > 0) await this.alert('unsigned_update', unsignedUpdate, alerts, reason);
      if (findings.length === 0) this.log.log(`code integrity verified clean (${reason}, manifest ${manifestPath})`);
      return onlyMissingManifest && !integrity.strict_mode ? [] : findings;
    } catch (e) {
      // Verification must never take the API down outside strict mode; the failure itself is logged.
      this.log.error(`code integrity check failed: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
      return [];
    } finally {
      this.running = false;
    }
  }

  /**
   * Live integrity status for the protection screen: verifies against the signed
   * manifest at read time (never a stored status field), so the screen cannot show
   * a stale or hand-entered result. Read-only: no alert is emitted from a read.
   */
  async liveStatus(): Promise<{ status: string; detail: string; checked_at: string; source: string; findings: number }> {
    const checked_at = new Date().toISOString();
    try {
      const { integrity } = await this.settings();
      if (!integrity.enabled) return { status: 'unknown', detail: 'Code integrity checks are off in Settings.', checked_at, source: 'live', findings: 0 };
      const root = this.codeRoot(integrity);
      const manifestPath =
        integrity.manifest_path || trustAnchors().integrityManifestPath || join(root, 'pmis', 'integrity-manifest.json');
      const findings = verifyIntegrity(root, readManifest(manifestPath), await this.publicKey(integrity), integrity.exclusions);
      if (findings.length === 0) return { status: 'ok', detail: '', checked_at, source: 'live', findings: 0 };
      return {
        status: 'mismatch',
        detail: findings.slice(0, 5).map((f) => `${f.kind}:${f.path}`).join(', '),
        checked_at, source: 'live', findings: findings.length,
      };
    } catch (e) {
      return { status: 'unknown', detail: e instanceof Error ? e.message.split('\n')[0]! : 'integrity check failed', checked_at, source: 'live', findings: 0 };
    }
  }

  /** Record + alert immediately through the central notifications door (audit, throttle, recipients, channels). */
  private async alert(
    kind: 'code_tamper' | 'unsigned_update',
    findings: IntegrityFinding[],
    alertSettings: IntegrityAlertSettings,
    reason: string,
  ): Promise<void> {
    const alert = buildIntegrityAlert(kind, findings, alertSettings);
    this.log.error(`${kind}: ${findings.length} integrity finding(s) (${reason}): ${findings.slice(0, 5).map((f) => `${f.kind}:${f.path}`).join(', ')}`);
    await this.syslog.write('error', 'code_integrity_alert', { kind, findings: findings.length, reason }, undefined).catch(() => undefined);
    if (!alert) return;
    const detail = {
      kind,
      reason,
      channels: alert.channels,
      recipient_roles: alert.recipient_roles,
      findings: findings.slice(0, 100),
      finding_count: findings.length,
    };
    await this.db.client.$transaction(async (tx) => {
      await this.runs.context(tx, 'code_integrity');
      await tx.$queryRaw`SELECT integrity_record_alert(
        ${kind}::text, ${JSON.stringify(detail)}::jsonb, ${alertSettings.throttle_minutes}::int,
        ${alert.channels}::text[], ${alert.recipient_user_ids}::uuid[],
        ${`${alert.title_en} / ${alert.title_ar}`}::text, ${`${alert.body_en}\n${alert.body_ar}`}::text) AS emitted`;
    });
  }
}
