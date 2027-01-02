import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { applyContext, jobContext } from '../common/context';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { parse, reasonSchema, uuidSchema } from '../common/zod';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { Prisma } from '../generated/prisma/client';
import { ExternalIntegrationsService } from '../integrations/external-integrations.service';
import { requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/pinned-https';
import { checkWebhookUrl } from '../common/pinned-https';
import { PdfService } from '../pdf/pdf.service';
import { DbDoorService } from '../platform/db-door';
import { TickingJobService } from '../platform/ticking-job.service';
import {
  activationReadiness, complianceHtml, effectiveSettings, leadBucket, manifestLines, minimalPdf, nightlyDue,
  reconcileDiffs, sha256Hex, signApprovalToken, sourceEnabled, verifyApprovalToken,
  type AutomationSuiteSettings, type JiraItem, type PmisItem,
} from './automation-suite.rules';
import { signPackRouted, verifyPackRouted } from './pack-signing';

type J = Record<string, unknown>;
const TICK_MS = 15 * 60_000;

const settingsBody = z.object({
  config: z.record(z.string(), z.unknown()),
  jira_token: z.string().trim().min(1).max(2000).nullable().optional(),
  clear_jira_token: z.boolean().optional(),
  reason: reasonSchema,
}).strict();

const gateWatchBody = z.object({
  gate_key: z.string().trim().min(1).max(80),
  subject_id: z.string().trim().min(1).max(200),
  title: z.string().trim().min(1).max(300),
  due_at: z.string().datetime({ offset: true }),
  approver_id: uuidSchema.nullable().optional(),
  reason: reasonSchema,
}).strict();

const approveBody = z.object({
  token: z.string().trim().min(10).max(2000),
  action: z.enum(['approve', 'dismiss']).default('approve'),
}).strict();

const reasonBody = z.object({ reason: reasonSchema }).strict();

/**
 * AUTO-02/03/04 (migration 12701). One ticking service over the existing engines:
 * predictive SLA alerts reuse register_records + Teams/Slack notify + in-app
 * reg_notify; compliance packs reuse steering/gate decisions + the PDF engine;
 * nightly reconciliation reuses the ERP integration doors and adds Jira REST.
 * Everything is off by default and switched on from Settings > Alerts >
 * Automation suite; secrets are sealed, never returned.
 */
@Injectable()
export class AutomationSuiteService extends TickingJobService {

  constructor(
    db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly external: ExternalIntegrationsService,
    private readonly pdf: PdfService,
    dbDoor: DbDoorService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    super(db, dbDoor, 'AutomationSuite', config, TICK_MS);
  }

  private secret(): string {
    return this.config.contextKey;
  }

  private encKey(): Buffer {
    const key = parseEncKey(this.config.totpEncKey);
    if (!key) throw new ProblemException(500, 'internal_error', { detail: 'The encryption key is not configured.' });
    return key;
  }

  private door<T>(sql: Prisma.Sql): Promise<T> {
    return this.dbDoor.doorJ<T>(sql);
  }

  /** Job-context door for the scheduler (signed job, no person). */
  private async jobDoor<T>(sql: Prisma.Sql): Promise<T> {
    const r = await this.dbDoor.doorJInOwnTransaction<T>(
      async (tx) => { await applyContext(tx, jobContext('automation_suite')); }, sql);
    return r as T;
  }

  private async settings(job = false): Promise<{ cfg: AutomationSuiteSettings; version: number; hasJira: boolean }> {
    const raw = job
      ? await this.jobDoor<J>(Prisma.sql`SELECT auto_suite_settings_json() AS j`)
      : await this.door<J>(Prisma.sql`SELECT auto_suite_settings_json() AS j`);
    const cfg = effectiveSettings(raw.config);
    if (!cfg.approval_link_base && this.config.appBaseUrl) cfg.approval_link_base = this.config.appBaseUrl;
    return {
      cfg,
      version: Number(raw.version ?? 1),
      hasJira: raw.has_jira_token === true,
    };
  }

  /* ---------------- settings (screen) ---------------- */

  async getSettings(auth: AuthContext): Promise<J> {
    void auth;
    await this.access.requireAdmin('admin.settings', 'view');
    const { cfg, version, hasJira } = await this.settings();
    return { config: cfg, version, has_jira_token: hasJira };
  }

  async readiness(auth: AuthContext): Promise<J> {
    void auth;
    await this.access.requireAdmin('admin.settings', 'view');
    const { cfg, hasJira } = await this.settings();
    const r = activationReadiness(cfg, hasJira);
    return { ready: r.ready, checks: r.checks, reconciliation_enabled: cfg.reconciliation_enabled,
      reconciliation_auto_fix_enabled: cfg.reconciliation_auto_fix_enabled };
  }

  /** Activate predictive + compliance only when readiness passes; reason is
   * audited. Reconciliation and its auto-fix keep their separate switches. */
  async activateAll(auth: AuthContext, raw: unknown): Promise<J> {
    const b = parse(reasonBody, raw);
    await this.access.requireAdmin('admin.settings', 'edit');
    await this.stepUp.require(auth);
    const { cfg, version, hasJira } = await this.settings();
    const r = activationReadiness(cfg, hasJira);
    if (!r.ready) {
      throw problems.validation(r.checks.filter((c) => !c.ok).map((c) => ({
        path: `/readiness/${c.key}`, code: 'invalid', message: c.detail })));
    }
    const next = { ...cfg, predictive_enabled: true, compliance_enabled: true };
    const saved = await this.door<J>(Prisma.sql`SELECT auto_suite_settings_save(
      ${JSON.stringify(next)}::jsonb, ${null}::text, ${false}::boolean,
      ${version}::int, ${b.reason}::text) AS j`);
    await this.door(Prisma.sql`SELECT log_audit_write('automation_suite_activate_all', 'automation_suite', '1',
      NULL, ${JSON.stringify({ checks: r.checks.map((c) => c.key), by: auth.user.id })}::jsonb, ${b.reason}::text) AS j`);
    return { activated: true, config: effectiveSettings(saved.config), version: saved.version, checks: r.checks };
  }

  async saveSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<J> {
    const b = parse(settingsBody, raw);
    await this.access.requireAdmin('admin.settings', 'edit');
    await this.stepUp.require(auth);
    const cfg = effectiveSettings(b.config);
    if (!cfg.approval_link_base && this.config.appBaseUrl) cfg.approval_link_base = this.config.appBaseUrl;
    if (cfg.jira.enabled && !/^https:\/\/[^/\s]+/.test(cfg.jira.base_url)) {
      throw problems.validation([{ path: '/config/jira/base_url', code: 'invalid',
        message: 'An https Jira base URL is required to enable Jira reconciliation.' }]);
    }
    const sealed = b.jira_token
      ? encryptSecret(this.encKey(), 'automation-suite:jira', Buffer.from(b.jira_token, 'utf8'))
      : null;
    const saved = await this.door<J>(Prisma.sql`SELECT auto_suite_settings_save(
      ${JSON.stringify(cfg)}::jsonb, ${sealed}::text, ${b.clear_jira_token === true}::boolean,
      ${parseIfMatch(ifMatch)}::int, ${b.reason}::text) AS j`);
    return { config: effectiveSettings(saved.config), version: saved.version, has_jira_token: saved.has_jira_token };
  }

  async saveGateWatch(raw: unknown): Promise<J> {
    const b = parse(gateWatchBody, raw);
    await this.access.requireAdmin('admin.settings', 'edit');
    return this.door<J>(Prisma.sql`SELECT auto_gate_watch_save(${b.gate_key}, ${b.subject_id}, ${b.title},
      ${b.due_at}::timestamptz, ${b.approver_id ?? null}::uuid, ${b.reason}) AS j`);
  }

  /* ---------------- AUTO-02 predictive SLA alerts ---------------- */

  async listAlerts(status: string | undefined): Promise<J> {
    await this.access.requireAdmin('admin.settings', 'view');
    return this.door<J>(Prisma.sql`SELECT auto_sla_alerts_json(${status ?? null}::text) AS j`);
  }

  /** Run the predictive scan now (admin) or from the scheduler (job=true). */
  async scanPredictive(job = false): Promise<J> {
    const { cfg } = await this.settings(job);
    if (!cfg.predictive_enabled) return { enabled: false, created: 0, candidates: 0 };
    const maxLead = Math.max(...cfg.lead_hours);
    const found = job
      ? await this.jobDoor<J>(Prisma.sql`SELECT auto_sla_candidates(${maxLead}::int, ${cfg.gate_sla_days}::int) AS j`)
      : await this.door<J>(Prisma.sql`SELECT auto_sla_candidates(${maxLead}::int, ${cfg.gate_sla_days}::int) AS j`);
    const candidates = (found.candidates as J[] | undefined) ?? [];
    let created = 0;
    for (const c of candidates) {
      const kind = String(c.source_kind);
      if (!sourceEnabled(kind, cfg)) continue;
      const bucket = leadBucket(Number(c.hours_left), cfg.lead_hours);
      if (bucket === null) continue;
      const dedupe = `${kind}:${String(c.source_id)}:${bucket}:${String(c.expires_at).slice(0, 10)}`;
      const nonce = randomUUID();
      const sql = Prisma.sql`SELECT auto_sla_alert_record(${kind}, ${String(c.source_id)}, ${String(c.title)},
        ${String(c.expires_at)}::timestamptz, ${bucket}::int, ${dedupe},
        ${(c.approver_id as string | null) ?? null}::uuid, ${nonce}) AS j`;
      const rec = job ? await this.jobDoor<J>(sql) : await this.door<J>(sql);
      if (rec.created !== true) continue;
      created += 1;
      const alertId = String(rec.id);
      const token = signApprovalToken(this.secret(), {
        alert_id: alertId, nonce,
        exp: Math.floor(Date.now() / 1000) + cfg.approval_token_hours * 3600,
      });
      const link = cfg.approval_link_base
        ? `${cfg.approval_link_base.replace(/\/$/, '')}/automation-suite/approve?token=${encodeURIComponent(token)}`
        : `/automation-suite/approve?token=${encodeURIComponent(token)}`;
      const title = `Expiry within ${bucket}h: ${String(c.title)}`;
      const text = `${String(c.title)} (${kind}) expires at ${String(c.expires_at)}. `
        + `Approve in one tap: ${link}`;
      const hasApprover = typeof c.approver_id === 'string' && c.approver_id.length > 0;
      const channels: J = { in_app: cfg.channels.in_app && hasApprover, mobile: cfg.channels.mobile && hasApprover };
      if (cfg.channels.teams) channels.teams = await this.tryNotify('teams', title, text, kind, job, alertId);
      if (cfg.channels.slack) channels.slack = await this.tryNotify('slack', title, text, kind, job, alertId);
      const mark = Prisma.sql`SELECT auto_sla_alert_channels(${alertId}::uuid, ${JSON.stringify(channels)}::jsonb) AS j`;
      if (job) await this.jobDoor(mark); else await this.door(mark);
    }
    return { enabled: true, created, candidates: candidates.length };
  }

  /** Queue on the existing Teams/Slack message tables: Teams drains through its
   * scheduler, Slack through slackDispatchQueued. Works for admin and job alike. */
  private async tryNotify(channel: 'teams' | 'slack', title: string, text: string, kind: string, job = false, dedupeSuffix = ''): Promise<string> {
    try {
      const dedupe = `auto-suite:${channel}:${kind}:${dedupeSuffix || title.slice(0, 120)}:${new Date().toISOString().slice(0, 13)}`;
      const sql = Prisma.sql`SELECT auto_channel_queue(${channel}, ${title.slice(0, 300)},
        ${text.slice(0, 2000)}, ${dedupe}) AS j`;
      if (job) await this.jobDoor(sql); else await this.door(sql);
      if (channel === 'slack') await this.external.slackDispatchQueued();
      if (channel === 'teams') await this.external.teamsDispatchSystem();
      return 'queued';
    } catch (e) {
      return `failed: ${e instanceof Error ? e.message.split('\n')[0]!.slice(0, 160) : 'error'}`;
    }
  }

  /** One-tap approval: the signed link from Teams/Slack/mobile, confirmed by the
   * signed-in approver; the nonce is consumed once in the database. */
  async approve(auth: AuthContext, raw: unknown): Promise<J> {
    void auth;
    const b = parse(approveBody, raw);
    const claim = verifyApprovalToken(this.secret(), b.token, Date.now());
    if (!claim) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'This approval link is invalid or expired.' });
    }
    return this.door<J>(Prisma.sql`SELECT auto_sla_alert_approve(${claim.alert_id}::uuid, ${claim.nonce}, ${b.action}) AS j`);
  }

  /* ---------------- AUTO-03 zero-touch compliance packs ---------------- */

  async listPacks(): Promise<J> {
    await this.access.requireAdmin('admin.settings', 'view');
    return this.door<J>(Prisma.sql`SELECT auto_compliance_packs_json() AS j`);
  }

  async packPdf(id: string): Promise<{ title: string; sha256: string; pdf: Buffer }> {
    await this.access.requireAdmin('admin.settings', 'view');
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const r = await this.door<J>(Prisma.sql`SELECT auto_compliance_pdf(${id}::uuid) AS j`);
    return {
      title: String(r.title), sha256: String(r.sha256),
      pdf: Buffer.from(String(r.pdf_base64), 'base64'),
    };
  }

  /** Discover new decisions and archive a signed PDF pack for each pending one. */
  async buildPacks(job = false): Promise<J> {
    const { cfg } = await this.settings(job);
    if (!cfg.compliance_enabled) return { enabled: false, discovered: 0, archived: 0 };
    const discover = Prisma.sql`SELECT auto_compliance_discover() AS j`;
    const found = job ? await this.jobDoor<J>(discover) : await this.door<J>(discover);
    const pendingSql = Prisma.sql`SELECT auto_compliance_pending(20) AS j`;
    const pending = job ? await this.jobDoor<J>(pendingSql) : await this.door<J>(pendingSql);
    const packs = (pending.packs as J[] | undefined) ?? [];
    let archived = 0;
    for (const pack of packs) {
      const trigger = String(pack.trigger_kind) as keyof AutomationSuiteSettings['compliance_triggers'];
      if (!cfg.compliance_triggers[trigger]) continue;
      const id = String(pack.id);
      try {
        const manifest = (pack.manifest as J | undefined) ?? {};
        const title = String(pack.title);
        let pdf: Buffer;
        try {
          pdf = await this.pdf.renderHtml(complianceHtml(title, trigger, manifest));
        } catch {
          pdf = minimalPdf(title, manifestLines(manifest));
        }
        const sha = sha256Hex(pdf);
        const signature = await signPackRouted(this.secret(), sha, cfg.signer_name);
        // The seal is verified through the same routed door before the pack
        // is archived; a seal that does not verify refuses the pack.
        if (!(await verifyPackRouted(this.secret(), sha, cfg.signer_name, signature))) {
          throw new Error('Compliance pack seal did not verify; the pack was not archived.');
        }
        const sql = Prisma.sql`SELECT auto_compliance_complete(${id}::uuid, ${pdf.toString('base64')},
          ${sha}, ${signature}, ${cfg.signer_name}) AS j`;
        if (job) await this.jobDoor(sql); else await this.door(sql);
        archived += 1;
      } catch (e) {
        const sql = Prisma.sql`SELECT auto_compliance_fail(${id}::uuid,
          ${e instanceof Error ? e.message.slice(0, 500) : 'pack failed'}) AS j`;
        if (job) await this.jobDoor(sql); else await this.door(sql);
      }
    }
    return { enabled: true, discovered: Number(found.discovered ?? 0), archived };
  }

  /* ---------------- AUTO-04 nightly reconciliation ---------------- */

  async listRuns(): Promise<J> {
    await this.access.requireAdmin('admin.settings', 'view');
    return this.door<J>(Prisma.sql`SELECT auto_reconciliation_runs_json() AS j`);
  }

  private async jiraIssues(cfg: AutomationSuiteSettings, job: boolean): Promise<JiraItem[]> {
    if (!cfg.jira.enabled) return [];
    const sealedSql = Prisma.sql`SELECT auto_suite_jira_secret() AS j`;
    const sealed = job ? await this.jobDoor<string | null>(sealedSql) : await this.door<string | null>(sealedSql);
    if (!sealed) throw new Error('Jira is enabled but no API token is sealed in Settings.');
    const token = decryptSecret(this.encKey(), 'automation-suite:jira', sealed).toString('utf8');
    const base = cfg.jira.base_url.replace(/\/$/, '');
    const jql = cfg.jira.jql || 'updated >= -30d ORDER BY updated DESC';
    const url = `${base}/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&maxResults=500&fields=status,summary`;
    const auth = cfg.jira.email
      ? `Basic ${Buffer.from(`${cfg.jira.email}:${token}`).toString('base64')}`
      : `Bearer ${token}`;
    // ARC-18: resolve once, validate every address, connect only to the
    // pinned addresses. A separate check then a bare request would resolve
    // the name again at connect time (DNS rebinding with the token aboard).
    const resolved = await resolveWebhookUrl(url);
    if ('error' in resolved) throw new Error(`Jira URL refused: ${resolved.error}`);
    const res = await requestPinnedHttpsBody(resolved.target, {
      method: 'GET',
      headers: { Authorization: auth, Accept: 'application/json' },
      timeoutMs: 20_000, maxResponseBytes: 16 * 1024 * 1024,
    });
    if (res.status < 200 || res.status >= 300) throw new Error(`Jira answered ${res.status}`);
    const data = JSON.parse(res.body.toString('utf8')) as J;
    const issues = (data.issues as J[] | undefined) ?? [];
    return issues.map((i) => {
      const fields = (i.fields as J | undefined) ?? {};
      const status = (fields.status as J | undefined) ?? {};
      return {
        key: String(i.key ?? ''),
        status: String(status.name ?? ''),
        summary: String(fields.summary ?? ''),
      };
    }).filter((i) => i.key);
  }

  /** PMIS vs ERP (existing integration doors) vs Jira; a report is sent only
   * when differences exist. A clean run is recorded silently. */
  async reconcile(job = false): Promise<J> {
    const { cfg } = await this.settings(job);
    if (!cfg.reconciliation_enabled) return { enabled: false, diff_count: 0, notified: false };
    try {
      const snapSql = Prisma.sql`SELECT auto_pmis_snapshot(${cfg.jira.jira_key_field}, ${cfg.jira.erp_ref_field}) AS j`;
      const snap = job ? await this.jobDoor<J>(snapSql) : await this.door<J>(snapSql);
      const pmis = ((snap.items as J[] | undefined) ?? []) as unknown as PmisItem[];
      let erpConflicts: unknown[] = [];
      if (cfg.erp.enabled) {
        const erpSql = Prisma.sql`SELECT integration_conflicts_json(NULL::uuid, NULL::text, 200::int) AS j`;
        const erp = job ? await this.jobDoor<J>(erpSql) : await this.door<J>(erpSql);
        const list = (erp.conflicts ?? erp.items ?? erp.rows) as unknown;
        erpConflicts = Array.isArray(list) ? list : [];
      }
      const jira = await this.jiraIssues(cfg, job);
      const diffs = reconcileDiffs(pmis, jira, erpConflicts);
      const report: J = {
        pmis_count: pmis.length, jira_count: jira.length,
        erp_open_conflicts: erpConflicts.length, diffs,
        generated_at: new Date().toISOString(), auto_fix_enabled: cfg.reconciliation_auto_fix_enabled,
      };
      let notified = false;
      if (diffs.length > 0) {
        const title = `Nightly reconciliation: ${diffs.length} difference(s)`;
        const text = diffs.slice(0, 20).map((d) => `- [${d.source}] ${d.detail}`).join('\n').slice(0, 2000);
        if (cfg.report_channels.teams) notified = (await this.tryNotify('teams', title, text, 'reconciliation', job)) === 'queued' || notified;
        if (cfg.report_channels.slack) notified = (await this.tryNotify('slack', title, text, 'reconciliation', job)) === 'queued' || notified;
      }
      const sql = Prisma.sql`SELECT auto_reconciliation_record(
        ${diffs.length > 0 ? 'differences' : 'clean'}, ${diffs.length}::int,
        ${JSON.stringify(report)}::jsonb, ${notified}::boolean, NULL::text) AS j`;
      const rec = job ? await this.jobDoor<J>(sql) : await this.door<J>(sql);
      return { enabled: true, ...rec, report };
    } catch (e) {
      const message = e instanceof Error ? e.message.slice(0, 500) : 'reconciliation failed';
      const sql = Prisma.sql`SELECT auto_reconciliation_record('failed', 0::int, '{}'::jsonb, false::boolean, ${message}) AS j`;
      if (job) await this.jobDoor(sql); else await this.door(sql);
      throw new ProblemException(502, 'internal_error', { detail: message });
    }
  }

  /* ---------------- manual run + scheduler ---------------- */

  async runNow(auth: AuthContext, raw: unknown): Promise<J> {
    void auth;
    parse(reasonBody, raw);
    await this.access.requireAdmin('admin.settings', 'edit');
    const predictive = await this.scanPredictive(false);
    const compliance = await this.buildPacks(false);
    let reconciliation: J;
    try {
      reconciliation = await this.reconcile(false);
    } catch (e) {
      reconciliation = { error: e instanceof Error ? e.message : 'failed' };
    }
    return { predictive, compliance, reconciliation };
  }

  protected tick(): void {
    this.busy ??= this.tickInner()
      .catch((e) => this.log.warn(`tick failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`))
      .finally(() => { this.busy = null; });
  }

  private async tickInner(): Promise<void> {
    const { cfg } = await this.settings(true);
    if (cfg.predictive_enabled) await this.scanPredictive(true);
    if (cfg.compliance_enabled) await this.buildPacks(true);
    if (cfg.reconciliation_enabled
      && nightlyDue(new Date(), cfg.reconciliation_hour, cfg.reconciliation_timezone)) {
      const key = new Date().toISOString().slice(0, 13);
      const claimed = await this.jobDoor<{ claimed: boolean }>(
        Prisma.sql`SELECT auto_suite_nightly_claim(${key}::text) AS j`).catch(() => ({ claimed: false }));
      if (claimed.claimed) {
        await this.reconcile(true).catch((e) =>
          this.log.warn(`nightly reconciliation failed: ${e instanceof Error ? e.message : 'error'}`));
      }
    }
  }
}
