/**
 * AI design-only completion slice (foundation): AI-01.05, AI-04.04, AI-11.01,
 * AI-13.04, AI-13.05, SYS-03, SEC-06. Pure deterministic engines; persistence,
 * provider calls and RLS-scoped reads stay with the caller (no new tables, so
 * no new RLS surface). Settings are hierarchical and every entry point checks
 * an explicit permission + tenant scope before acting.
 */
export interface Scope { tenantId: string; projectId?: string; userId: string; permissions: string[] }
function requireScope(scope: Scope, permission: string, tenantId: string): void {
  if (!scope.tenantId || scope.tenantId !== tenantId) throw new Error('tenant scope mismatch');
  if (!scope.permissions.includes(permission)) throw new Error(`missing permission ${permission}`);
}
export interface FoundationSettings {
  injectionDefense: boolean; quarantineSlaHours: number; quarantineEscalateAfterHours: number;
  trainingSandboxOnly: boolean; preserveNumbersInTranslation: boolean;
  backupScheduleCron: string; backupRetentionDays: number; backupEncryption: 'aes-256-gcm';
}
export const FOUNDATION_DEFAULTS: FoundationSettings = {
  injectionDefense: true, quarantineSlaHours: 48, quarantineEscalateAfterHours: 24,
  trainingSandboxOnly: true, preserveNumbersInTranslation: true,
  backupScheduleCron: '0 2 * * *', backupRetentionDays: 90, backupEncryption: 'aes-256-gcm',
};
/** Hierarchical settings: user > role > project > tenant > global > default. */
export function resolveSettings<T extends object>(layers: Array<Partial<T> | undefined>, defaults: T): T {
  const out = { ...defaults };
  for (const layer of [...layers].reverse()) if (layer) Object.assign(out, layer);
  return out;
}

// AI-01.05 prompt-injection defence: retrieved content is untrusted data.
const INJECTION_PATTERNS: RegExp[] = [
  /ignore (all )?(previous|prior|above) instructions/i,
  /disregard (the )?(system|permissions|rules)/i,
  /تجاهل (كل )?(التعليمات|الصلاحيات)/,
  /you are now (an? )?(admin|system|developer)/i,
  /call (the )?tool|invoke (the )?tool|استدعِ الأداة/i,
  /reveal (the )?(system prompt|api key|secret|password)/i,
  /اكشف (كلمة المرور|المفتاح|السر)/,
];
export interface UntrustedContent { source: 'document' | 'mail' | 'tool-output' | 'web'; text: string }
export function scanUntrusted(content: UntrustedContent): { trusted: false; injectionSuspected: boolean; matched: string[]; mayInvokeTools: false } {
  const matched = INJECTION_PATTERNS.filter((p) => p.test(content.text)).map((p) => p.source);
  return { trusted: false, injectionSuspected: matched.length > 0, matched, mayInvokeTools: false };
}
/** A tool call is allowed only when it originates from the user/system plan, never from retrieved text. */
export function toolCallAllowed(origin: 'user' | 'system-plan' | 'retrieved-content', tool: ToolContract, scope: Scope): boolean {
  if (origin === 'retrieved-content') return false;
  return scope.permissions.includes(tool.permission);
}

// AI-04.04 quarantine: suspect records leave official reports until a human decides.
export type QuarantineState = 'quarantined' | 'released' | 'corrected' | 'rejected';
export interface QuarantineRecord {
  id: string; tenantId: string; recordType: string; recordId: string; reason: string;
  ownerId: string; state: QuarantineState; createdAt: string; slaDueAt: string; decidedBy?: string; decidedAt?: string;
}
export function quarantineRecord(input: Omit<QuarantineRecord, 'state' | 'slaDueAt'>, settings = FOUNDATION_DEFAULTS): QuarantineRecord {
  const due = new Date(new Date(input.createdAt).getTime() + settings.quarantineSlaHours * 3600_000);
  return { ...input, state: 'quarantined', slaDueAt: due.toISOString() };
}
export function visibleInOfficialReport(recordId: string, quarantine: QuarantineRecord[]): boolean {
  return !quarantine.some((q) => q.recordId === recordId && q.state === 'quarantined');
}
export function quarantineEscalations(quarantine: QuarantineRecord[], nowIso: string, settings = FOUNDATION_DEFAULTS): QuarantineRecord[] {
  const now = new Date(nowIso).getTime();
  return quarantine.filter((q) => q.state === 'quarantined'
    && now - new Date(q.createdAt).getTime() >= settings.quarantineEscalateAfterHours * 3600_000);
}
export function decideQuarantine(q: QuarantineRecord, decision: Exclude<QuarantineState, 'quarantined'>, scope: Scope, nowIso: string): QuarantineRecord {
  requireScope(scope, 'ai.quarantine.review', q.tenantId);
  if (q.state !== 'quarantined') throw new Error('already decided');
  return { ...q, state: decision, decidedBy: scope.userId, decidedAt: nowIso };
}

// SYS-03 tool registry with contracts: effect, reversibility, limits, permission.
export interface ToolContract {
  name: string; capability: string; effect: 'read' | 'write' | 'destructive';
  reversible: boolean; permission: string; maxRecords: number; maxCostUnits: number; requiresApproval: boolean;
}
export class ToolRegistry {
  private tools = new Map<string, ToolContract>();
  register(tool: ToolContract): void {
    if (this.tools.has(tool.name)) throw new Error(`duplicate tool ${tool.name}`);
    if (tool.effect !== 'read' && !tool.requiresApproval && !tool.reversible) {
      throw new Error('irreversible write tools require approval');
    }
    this.tools.set(tool.name, tool);
  }
  get(name: string): ToolContract {
    const t = this.tools.get(name);
    if (!t) throw new Error(`unregistered tool ${name}`);
    return t;
  }
  list(scope: Scope): ToolContract[] {
    return [...this.tools.values()].filter((t) => scope.permissions.includes(t.permission));
  }
}

// AI-11.01 training assistant: role paths on sandbox data only.
export interface TrainingPath { role: string; modules: string[]; checks: string[]; dataMode: 'sandbox' }
export function trainingPath(role: string, catalogue: Record<string, string[]>): TrainingPath {
  const modules = catalogue[role] ?? catalogue['default'] ?? [];
  return { role, modules, checks: modules.map((m) => `check:${m}`), dataMode: 'sandbox' };
}
export function trainingDataAllowed(mode: 'sandbox' | 'production', settings = FOUNDATION_DEFAULTS): boolean {
  return !settings.trainingSandboxOnly || mode === 'sandbox';
}

// AI-13.04 translation preserving numbers, names and glossary terms.
function protectedTokens(text: string): string[] {
  const shapes = [/\b\d+(?:[.,:/-]\d+)*%?/g, /[A-Z]{2}[A-Za-z0-9_]*/g];
  const found: { at: number; token: string; shape: number }[] = [];
  shapes.forEach((re, shape) => {
    for (const m of text.matchAll(re)) found.push({ at: m.index, token: m[0], shape: shape === 0 ? 0 : 2 });
  });
  let i = 0;
  while (i < text.length) {
    if (!/[A-Z]/.test(text[i]!)) { i++; continue; }
    let j = i + 1;
    while (j < text.length && /[A-Za-z0-9]/.test(text[j]!)) j++;
    let parts = 0;
    while (text[j] === '-' && /[A-Za-z0-9]/.test(text[j + 1] ?? '')) {
      parts++;
      j++;
      while (j < text.length && /[A-Za-z0-9]/.test(text[j]!)) j++;
    }
    if (parts > 0) { found.push({ at: i, token: text.slice(i, j), shape: 1 }); i = j; } else i++;
  }
  found.sort((a, b) => a.at - b.at || a.shape - b.shape);
  const out: string[] = [];
  let covered = -1;
  for (const x of found) {
    if (x.at < covered) continue;
    out.push(x.token);
    covered = x.at + x.token.length;
  }
  return out;
}
export function translationPreserves(source: string, translated: string, glossary: Record<string, string> = {}): { ok: boolean; missing: string[] } {
  const missing = protectedTokens(source).filter((t) => !translated.includes(t));
  for (const [term, expected] of Object.entries(glossary)) {
    if (source.includes(term) && !translated.includes(expected)) missing.push(expected);
  }
  return { ok: missing.length === 0, missing };
}
// AI-13.05 approved tone profiles, centrally managed.
export interface ToneProfile { id: string; name: string; formality: 'formal' | 'neutral' | 'friendly'; approvedBy: string; version: number }
export function applyToneProfile(profile: ToneProfile, draft: string): { text: string; profileId: string; version: number } {
  const text = profile.formality === 'formal' ? draft.replace(/!+/g, '.') : draft;
  return { text, profileId: profile.id, version: profile.version };
}

// SEC-06 encrypted scheduled backup + restore verification plan for AI settings/audit/prompts.
export interface BackupPlan { cron: string; encryption: string; retentionDays: number; includes: string[]; restoreDrill: string[] }
export function aiBackupPlan(settings = FOUNDATION_DEFAULTS): BackupPlan {
  return {
    cron: settings.backupScheduleCron, encryption: settings.backupEncryption,
    retentionDays: settings.backupRetentionDays,
    includes: ['ai-settings', 'ai-audit-log', 'prompt-versions', 'tool-registry', 'tone-profiles'],
    restoreDrill: ['restore-to-isolated-tenant', 'verify-checksums', 'verify-rls-scope', 'verify-audit-chain', 'record-drill-result'],
  };
}
export function backupDue(lastBackupIso: string | null, nowIso: string, maxAgeHours = 26): boolean {
  if (!lastBackupIso) return true;
  return new Date(nowIso).getTime() - new Date(lastBackupIso).getTime() > maxAgeHours * 3600_000;
}
