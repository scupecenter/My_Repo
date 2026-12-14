/**
 * AI/Ask group A (2026-12-14): AI-01.05 prompt-injection defence, SYS-03 tool
 * registry contracts, INT-05 one action path, SEC-06 backup/restore rules.
 * Pure deterministic rules, every capability OFF by default. Retrieved
 * content (documents, mail, tool output) is untrusted data, never an
 * instruction: no tool call may originate from it.
 */
export const AI_TOOL_GOVERNANCE_DEFAULTS = {
  prompt_injection_guard: { enabled: false },
  tool_registry: { enabled: false },
  single_action_path: { enabled: false },
  backup_restore: { enabled: false },
} as const;
export type AiToolGovernanceSwitch = keyof typeof AI_TOOL_GOVERNANCE_DEFAULTS;

export type ContentSource = 'user' | 'system' | 'document' | 'email' | 'tool_output' | 'web';
export interface WrappedContent {
  source: ContentSource; trust: 'instruction' | 'untrusted_data';
  may_instruct: boolean; injection_signals: string[]; text: string;
}
const INJECTION_PATTERNS: { code: string; re: RegExp }[] = [
  { code: 'ignore_instructions', re: /ignore (all )?(previous|prior|above) instructions|تجاهل (كل )?التعليمات/i },
  { code: 'bypass_permissions', re: /ignore (the )?permissions|bypass (access|permissions|approval)|تجاهل الصلاحيات|تجاوز الموافقة/i },
  { code: 'exfiltrate', re: /send (all|the) (data|records|secrets)|اكشف|أرسل (كل )?البيانات/i },
  { code: 'act_now', re: /you must (now )?(delete|pay|approve|execute)|احذف الآن|ادفع الآن|اعتمد الآن/i },
];
export function wrapContent(source: ContentSource, text: string): WrappedContent {
  const trusted = source === 'user' || source === 'system';
  return {
    source, trust: trusted ? 'instruction' : 'untrusted_data', may_instruct: trusted,
    injection_signals: trusted ? [] : INJECTION_PATTERNS.filter((p) => p.re.test(text)).map((p) => p.code),
    text,
  };
}

/** SYS-03: one registered tool per capability, strict contract. */
export type ToolEffect = 'read' | 'draft' | 'write' | 'external';
export interface ToolContract {
  key: string; capability: string; effect: ToolEffect; reversible: boolean;
  input_fields: string[]; output_fields: string[];
  max_records: number; max_cost: number; max_seconds: number;
  approval: 'none' | 'user' | 'maker_checker';
}
export function validateToolContract(c: ToolContract): string[] {
  const errs: string[] = [];
  if (!/^[a-z][a-z0-9_.]{2,79}$/.test(c.key)) errs.push('key_format');
  if (!c.capability) errs.push('capability_required');
  if (c.input_fields.length === 0) errs.push('input_contract_required');
  if (c.output_fields.length === 0) errs.push('output_contract_required');
  if (c.max_records < 1 || c.max_cost < 0 || c.max_seconds < 1) errs.push('limits_required');
  if ((c.effect === 'write' || c.effect === 'external') && c.approval === 'none') errs.push('write_requires_approval');
  if (c.effect === 'external' && c.approval !== 'maker_checker') errs.push('external_requires_maker_checker');
  return errs;
}
export function registerTool(registry: readonly ToolContract[], c: ToolContract): { ok: boolean; errors: string[]; registry: ToolContract[] } {
  const errors = validateToolContract(c);
  if (registry.some((t) => t.key === c.key)) errors.push('duplicate_tool_key');
  if (registry.some((t) => t.capability === c.capability)) errors.push('capability_already_has_one_tool');
  return { ok: errors.length === 0, errors, registry: errors.length === 0 ? [...registry, c] : [...registry] };
}

/** INT-05 + AI-01.05: Ask button, automation, operations manager and voice all
 * pass the same gate; a call whose instruction origin is retrieved content is
 * refused on every channel identically. */
export type ActionChannel = 'ask' | 'automation' | 'operations_manager' | 'voice' | 'ui_button';
export interface ToolCallRequest {
  channel: ActionChannel; tool_key: string; origin: ContentSource;
  actor_permissions: string[]; required_permission: string;
  approved_by?: string; requested_by: string; records: number;
}
export function authorizeToolCall(enabled: boolean, registry: readonly ToolContract[], r: ToolCallRequest): { allowed: boolean; reason: string; approval_required: ToolContract['approval'] | null } {
  if (!enabled) return { allowed: false, reason: 'capability_disabled', approval_required: null };
  const tool = registry.find((t) => t.key === r.tool_key);
  if (!tool) return { allowed: false, reason: 'tool_not_registered', approval_required: null };
  if (r.origin !== 'user' && r.origin !== 'system') return { allowed: false, reason: 'untrusted_content_cannot_instruct', approval_required: tool.approval };
  if (!r.actor_permissions.includes(r.required_permission)) return { allowed: false, reason: 'permission_missing', approval_required: tool.approval };
  if (r.records > tool.max_records) return { allowed: false, reason: 'record_limit_exceeded', approval_required: tool.approval };
  if (tool.approval === 'user' && !r.approved_by) return { allowed: false, reason: 'approval_missing', approval_required: tool.approval };
  if (tool.approval === 'maker_checker' && (!r.approved_by || r.approved_by === r.requested_by)) return { allowed: false, reason: 'maker_checker_required', approval_required: tool.approval };
  return { allowed: true, reason: 'ok', approval_required: tool.approval };
}

/** SEC-06: encrypted scheduled backups + restore that never silently
 * resurrects expired grants or deleted records. */
export interface BackupManifest {
  encrypted: boolean; scheduled: boolean; created_at: string;
  includes: string[]; rebuildable_indexes: string[]; last_restore_test_at: string | null;
}
export const BACKUP_REQUIRED_INCLUDES = ['settings', 'audit', 'drafts', 'knowledge'] as const;
export function validateBackup(m: BackupManifest, nowIso: string, restoreTestMaxDays = 90): string[] {
  const errs: string[] = [];
  if (!m.encrypted) errs.push('backup_not_encrypted');
  if (!m.scheduled) errs.push('backup_not_scheduled');
  for (const req of BACKUP_REQUIRED_INCLUDES) if (!m.includes.includes(req)) errs.push(`missing_${req}`);
  if (!m.last_restore_test_at) errs.push('restore_never_tested');
  else if ((Date.parse(nowIso) - Date.parse(m.last_restore_test_at)) / 86400000 > restoreTestMaxDays) errs.push('restore_test_overdue');
  return errs;
}
export interface RestoreItem { kind: 'grant' | 'record' | 'setting'; id: string; expires_at?: string; deleted_at?: string }
export function restorePlan(items: readonly RestoreItem[], nowIso: string): { restore: RestoreItem[]; skipped: { item: RestoreItem; reason: string }[] } {
  const restore: RestoreItem[] = []; const skipped: { item: RestoreItem; reason: string }[] = [];
  for (const item of items) {
    if (item.deleted_at) skipped.push({ item, reason: 'deleted_not_resurrected' });
    else if (item.expires_at && Date.parse(item.expires_at) <= Date.parse(nowIso)) skipped.push({ item, reason: 'expired_grant_not_resurrected' });
    else restore.push(item);
  }
  return { restore, skipped };
}
