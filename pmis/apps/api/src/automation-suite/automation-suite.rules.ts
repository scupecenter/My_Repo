import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { AutomationSuiteSettings } from './automation-suite.types';

export type { AutomationSuiteSettings };

/** AUTO-02/03/04 pure rules: settings shape, lead-time buckets, signed one-tap
 * approval tokens, compliance-pack rendering/signing and reconciliation diffs.
 * No I/O here; the service owns database doors and channel dispatch. */


const DEFAULT_SETTINGS: AutomationSuiteSettings = {
  predictive_enabled: false,
  lead_hours: [48, 24],
  sources: { ptw: true, hse: true, dlp: true, pmo_gate: true },
  channels: { in_app: true, teams: true, slack: true, mobile: true },
  gate_sla_days: 7,
  approval_link_base: '',
  approval_token_hours: 72,
  compliance_enabled: false,
  compliance_triggers: { committee: true, stage_gate: true, project_closure: true },
  signer_name: 'Workspace automation',
  reconciliation_enabled: false,
  reconciliation_auto_fix_enabled: false,
  reconciliation_hour: 2,
  reconciliation_timezone: 'Africa/Tripoli',
  jira: { enabled: false, base_url: '', email: '', jql: '', jira_key_field: 'jira_key', erp_ref_field: 'erp_ref' },
  erp: { enabled: true },
  report_channels: { teams: true, slack: true, in_app: true },
};

const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const intIn = (v: unknown, d: number, lo: number, hi: number): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : d;
const str = (v: unknown, d: string, max = 500): string =>
  typeof v === 'string' && v.length <= max ? v : d;
const obj = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Merge a stored/partial config over the defaults; unknown keys are dropped. */
export function effectiveSettings(raw: unknown): AutomationSuiteSettings {
  const c = obj(raw);
  const d = DEFAULT_SETTINGS;
  const sources = obj(c.sources);
  const channels = obj(c.channels);
  const triggers = obj(c.compliance_triggers);
  const jira = obj(c.jira);
  const erp = obj(c.erp);
  const report = obj(c.report_channels);
  const leads = Array.isArray(c.lead_hours)
    ? [...new Set(c.lead_hours.filter((n): n is number =>
        typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 8760))].sort((a, b) => b - a)
    : d.lead_hours;
  return {
    predictive_enabled: bool(c.predictive_enabled, d.predictive_enabled),
    lead_hours: leads.length ? leads.slice(0, 8) : d.lead_hours,
    sources: {
      ptw: bool(sources.ptw, true), hse: bool(sources.hse, true),
      dlp: bool(sources.dlp, true), pmo_gate: bool(sources.pmo_gate, true),
    },
    channels: {
      in_app: bool(channels.in_app, true), teams: bool(channels.teams, true),
      slack: bool(channels.slack, true), mobile: bool(channels.mobile, true),
    },
    gate_sla_days: intIn(c.gate_sla_days, d.gate_sla_days, 1, 365),
    approval_link_base: str(c.approval_link_base, '', 500),
    approval_token_hours: intIn(c.approval_token_hours, d.approval_token_hours, 1, 720),
    compliance_enabled: bool(c.compliance_enabled, d.compliance_enabled),
    compliance_triggers: {
      committee: bool(triggers.committee, true), stage_gate: bool(triggers.stage_gate, true),
      project_closure: bool(triggers.project_closure, true),
    },
    signer_name: str(c.signer_name, d.signer_name, 160) || d.signer_name,
    reconciliation_enabled: bool(c.reconciliation_enabled, d.reconciliation_enabled),
    reconciliation_auto_fix_enabled: bool(c.reconciliation_auto_fix_enabled, false),
    reconciliation_hour: intIn(c.reconciliation_hour, d.reconciliation_hour, 0, 23),
    reconciliation_timezone: str(c.reconciliation_timezone, d.reconciliation_timezone, 80) || d.reconciliation_timezone,
    jira: {
      enabled: bool(jira.enabled, false),
      base_url: str(jira.base_url, '', 500),
      email: str(jira.email, '', 320),
      jql: str(jira.jql, '', 2000),
      jira_key_field: str(jira.jira_key_field, 'jira_key', 80) || 'jira_key',
      erp_ref_field: str(jira.erp_ref_field, 'erp_ref', 80) || 'erp_ref',
    },
    erp: { enabled: bool(erp.enabled, true) },
    report_channels: {
      teams: bool(report.teams, true), slack: bool(report.slack, true), in_app: bool(report.in_app, true),
    },
  };
}

/** The lead bucket an item falls in now: the smallest configured lead that still
 * covers the hours left (48 then 24 by default), or null when not yet due. */
export function leadBucket(hoursLeft: number, leads: number[]): number | null {
  if (!Number.isFinite(hoursLeft) || hoursLeft < -1) return null;
  const sorted = [...leads].sort((a, b) => a - b);
  for (const lead of sorted) if (hoursLeft <= lead) return lead;
  return null;
}

export function sourceEnabled(kind: string, s: AutomationSuiteSettings): boolean {
  if (kind === 'ptw') return s.sources.ptw;
  if (kind === 'hse_certificate' || kind === 'ppe_inspection') return s.sources.hse;
  if (kind === 'dlp_warranty') return s.sources.dlp;
  if (kind === 'pmo_gate') return s.sources.pmo_gate;
  return false;
}

/* ---------------- one-tap approval token (HMAC, single-use nonce in DB) ---------------- */

interface ApprovalClaim { alert_id: string; nonce: string; exp: number }

const b64url = (b: Buffer): string => b.toString('base64url');

export function signApprovalToken(secret: string, claim: ApprovalClaim): string {
  const payload = b64url(Buffer.from(JSON.stringify(claim), 'utf8'));
  const sig = createHmac('sha256', secret).update(payload).digest();
  return `${payload}.${b64url(sig)}`;
}

export function verifyApprovalToken(secret: string, token: string, nowMs: number): ApprovalClaim | null {
  const [payload, sig, extra] = token.split('.');
  if (!payload || !sig || extra !== undefined) return null;
  const expected = createHmac('sha256', secret).update(payload).digest();
  let given: Buffer;
  try { given = Buffer.from(sig, 'base64url'); } catch { return null; }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const claim = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as ApprovalClaim;
    if (typeof claim.alert_id !== 'string' || typeof claim.nonce !== 'string'
      || typeof claim.exp !== 'number' || claim.exp * 1000 <= nowMs) return null;
    return claim;
  } catch { return null; }
}

/* ---------------- compliance pack (AUTO-03) ---------------- */

export const sha256Hex = (data: Buffer | string): string =>
  createHash('sha256').update(data).digest('hex');

export const signPack = (secret: string, sha256: string, signer: string): string =>
  createHmac('sha256', secret).update(`${sha256}|${signer}`).digest('hex');

const esc = (v: unknown): string => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const pretty = (v: unknown): string => esc(JSON.stringify(v ?? null, null, 2));

/** The pack document: minutes, attendance, decision, approval chain, audit. */
export function complianceHtml(title: string, triggerKind: string, manifest: Record<string, unknown>): string {
  const section = (name: string, value: unknown): string =>
    `<h2>${esc(name)}</h2><pre>${typeof value === 'string' ? esc(value) : pretty(value)}</pre>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font-family:sans-serif;margin:40px;color:#111}h1{font-size:20px}h2{font-size:15px;margin-top:28px}
pre{white-space:pre-wrap;word-break:break-word;background:#f6f6f6;padding:12px;font-size:11px}</style></head>
<body><h1>${esc(title)}</h1><p>Trigger: ${esc(triggerKind)} · Generated automatically by Workspace (zero-touch compliance pack).</p>
${section('Minutes', manifest.minutes ?? '')}
${section('Attendance', manifest.attendance ?? [])}
${section('Decision', manifest.decision ?? {})}
${section('Approval chain', manifest.approval_chain ?? [])}
${section('Audit trail', manifest.audit ?? [])}
</body></html>`;
}

/** A minimal, valid single-document PDF (text lines) used when the Chromium PDF
 * engine is off, so a zero-touch pack is never blocked by an optional engine. */
export function minimalPdf(title: string, lines: string[]): Buffer {
  const clean = (s: string): string => s.replace(/[^\x20-\x7E]/g, '?')
    .replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)').slice(0, 110);
  const all = [title, '', ...lines].slice(0, 220);
  const pages: string[][] = [];
  for (let i = 0; i < all.length; i += 45) pages.push(all.slice(i, i + 45));
  const objects: string[] = [];
  const pageIds = pages.map((_, i) => 3 + i * 2);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  pages.forEach((page, i) => {
    const contentId = pageIds[i]! + 1;
    const text = page.map((line, j) =>
      `BT /F1 ${j === 0 && i === 0 ? 14 : 9} Tf 40 ${790 - j * 16} Td (${clean(line)}) Tj ET`).join('\n');
    objects[pageIds[i]!] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] `
      + `/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> `
      + `/Contents ${contentId} 0 R >>`;
    objects[contentId] = `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`;
  });
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = Buffer.byteLength(pdf);
    pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) {
    pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

export function manifestLines(manifest: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const key of ['minutes', 'attendance', 'decision', 'approval_chain', 'audit']) {
    out.push(`== ${key} ==`);
    const v = manifest[key];
    out.push(...(typeof v === 'string' ? v.split('\n') : JSON.stringify(v ?? null, null, 1).split('\n')));
  }
  return out;
}

/* ---------------- reconciliation (AUTO-04) ---------------- */

export interface PmisItem { key: string; register_key: string; status: string; jira_key: string | null; erp_ref: string | null }
export interface JiraItem { key: string; status: string; summary: string }
export interface Diff { source: 'jira' | 'erp'; kind: string; key: string; detail: string }

const normStatus = (s: string): string => s.trim().toLowerCase().replace(/[\s_-]+/g, ' ');

/** Differences only: Jira issues with no PMIS record, PMIS records whose Jira
 * issue vanished or whose status disagrees, and open ERP conflicts. */
export function reconcileDiffs(pmis: PmisItem[], jira: JiraItem[], erpConflicts: unknown[]): Diff[] {
  const diffs: Diff[] = [];
  const byJiraKey = new Map<string, PmisItem>();
  for (const item of pmis) if (item.jira_key) byJiraKey.set(item.jira_key, item);
  const jiraKeys = new Set(jira.map((j) => j.key));
  for (const issue of jira) {
    const linked = byJiraKey.get(issue.key);
    if (!linked) {
      diffs.push({ source: 'jira', kind: 'missing_in_pmis', key: issue.key,
        detail: `Jira ${issue.key} (${issue.summary}) has no linked PMIS record.` });
    } else if (normStatus(linked.status) !== normStatus(issue.status)
      && !['in_review', 'in_approval', 'entry'].includes(linked.status)) {
      diffs.push({ source: 'jira', kind: 'status_mismatch', key: issue.key,
        detail: `Jira ${issue.key} is "${issue.status}" but PMIS ${linked.key} is "${linked.status}".` });
    }
  }
  for (const item of pmis) {
    if (item.jira_key && jira.length > 0 && !jiraKeys.has(item.jira_key)) {
      diffs.push({ source: 'jira', kind: 'missing_in_jira', key: item.jira_key,
        detail: `PMIS ${item.key} links Jira ${item.jira_key}, which the Jira query did not return.` });
    }
  }
  for (const raw of erpConflicts) {
    const c = obj(raw);
    const state = typeof c.state === 'string' ? c.state : 'open';
    if (state === 'resolved' || state === 'closed') continue;
    diffs.push({ source: 'erp', kind: 'erp_conflict',
      key: String(c.id ?? c.record_ref ?? c.register_key ?? 'erp'),
      detail: `Open ERP reconciliation conflict (${state})${c.register_key ? ` on ${String(c.register_key)}` : ''}.` });
  }
  return diffs;
}

/** True when the nightly run is due at this instant in the configured zone. */
export function nightlyDue(now: Date, hour: number, timeZone: string): boolean {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
    }).formatToParts(now);
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? -1);
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? -1);
    return h === hour && m < 15;
  } catch { return false; }
}

export interface ReadinessCheck { key: string; ok: boolean; detail: string }

/** Activation readiness: every prerequisite named, pass/fail explicit.
 * Reconciliation stays a separate switch (off by default) and is reported,
 * never silently enabled by Activate all. */
export function activationReadiness(s: AutomationSuiteSettings, hasJiraToken: boolean): { ready: boolean; checks: ReadinessCheck[] } {
  const checks: ReadinessCheck[] = [
    { key: 'approval_link_base', ok: /^https?:\/\/[^/\s]+/.test(s.approval_link_base),
      detail: s.approval_link_base || 'Set APP_PUBLIC_URL or the approval link base so one-tap links are absolute.' },
    { key: 'channels', ok: s.channels.in_app || s.channels.teams || s.channels.slack,
      detail: 'At least one alert channel (in-app, Teams or Slack) must be on.' },
    { key: 'sources', ok: s.sources.ptw || s.sources.hse || s.sources.dlp || s.sources.pmo_gate,
      detail: 'At least one predictive source must be on.' },
    { key: 'signer', ok: s.signer_name.trim().length > 0, detail: 'Compliance packs need a signer name.' },
    { key: 'jira', ok: !s.jira.enabled || (/^https:\/\/[^/\s]+/.test(s.jira.base_url) && hasJiraToken),
      detail: s.jira.enabled ? 'Jira needs an https base URL and a sealed token.' : 'Jira reconciliation is off (separate switch).' },
    { key: 'reconciliation_auto_fix', ok: true,
      detail: s.reconciliation_auto_fix_enabled ? 'Auto-fix is ON (separate switch).' : 'Auto-fix is OFF by default (separate switch).' },
  ];
  return { ready: checks.every((c) => c.ok), checks };
}
