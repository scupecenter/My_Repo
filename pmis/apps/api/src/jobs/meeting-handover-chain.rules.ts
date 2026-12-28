/**
 * Gaps 4+5 (migration 999996): Meeting Action Items -> Tasks and the
 * Readiness/Handover -> As-Built -> Warranty/DLP -> Lessons Learned chain.
 *
 * The database owns execution (one automation_event_outbox, dedupe, retry,
 * dead-letter, gates). This module is the pure policy mirror used by the API
 * validation and the unit tests, so the shipped defaults and the refusal
 * rules are stated once in TypeScript and once in SQL, never guessed.
 *
 * Hard rules, not settings:
 *  - AI-extracted action items are proposals only. Nothing is created until
 *    a human confirms (status open + confirmed_by). can_execute stays false.
 *  - An action without the required owner/due/site/task definition never
 *    becomes an incomplete task; it escalates visibly in the Outbox.
 *  - Warranty/DLP never opens while Handover is incomplete when the gate is
 *    on, and DLP never closes without the required Lessons record.
 */

export interface MeetingActionsSettings {
  enabled: boolean;
  create_task_on_confirm: boolean;
  create_task_on_manual_add: boolean;
  register_meetings_enabled: boolean;
  task_def_code: string | null;
  require_owner: boolean;
  require_due: boolean;
  default_due_days: number;
  missing_owner_policy: 'escalate' | 'block';
  missing_due_policy: 'default' | 'escalate' | 'block';
  missing_site_policy: 'escalate' | 'block';
  notify_owner: boolean;
  notify_organizer_on_escalation: boolean;
}

export interface HandoverChainSettings {
  enabled: boolean;
  generate_as_built_on_handover_approved: boolean;
  generate_warranty_on_as_built_approved: boolean;
  generate_lessons_on_warranty_approved: boolean;
  generate_lessons_on_dlp_close: boolean;
  require_handover_complete_before_warranty: boolean;
  handover_requires_om_acceptance: boolean;
  handover_requires_hoto: boolean;
  require_as_built_approved_before_warranty: boolean;
  require_lessons_before_dlp_close: boolean;
  lessons_must_be_approved: boolean;
  /** Folded #4446: while on, the Lessons draft is generated at warranty
   * approval even if generate_lessons_on_warranty_approved is off. */
  lessons_mandatory: boolean;
  /** Folded #4446: an open critical NCR for the site blocks As-Built
   * generation at the Handover gate. */
  block_on_open_critical_ncr: boolean;
  warranty_months: number;
  warranty_start_basis: 'PAC' | 'Install' | 'OnAir';
}

export interface ChainSettings {
  enabled: boolean;
  version: number;
  meeting_actions: MeetingActionsSettings;
  handover_chain: HandoverChainSettings;
}

/** Shipped default: OFF (safe). Strict gates inside once an admin enables it. */
export const CHAIN_SETTINGS_DEFAULT: ChainSettings = {
  enabled: false,
  version: 0,
  meeting_actions: {
    enabled: true,
    create_task_on_confirm: true,
    create_task_on_manual_add: true,
    register_meetings_enabled: true,
    task_def_code: null,
    require_owner: true,
    require_due: false,
    default_due_days: 7,
    missing_owner_policy: 'escalate',
    missing_due_policy: 'default',
    missing_site_policy: 'escalate',
    notify_owner: true,
    notify_organizer_on_escalation: true,
  },
  handover_chain: {
    enabled: true,
    generate_as_built_on_handover_approved: true,
    generate_warranty_on_as_built_approved: true,
    generate_lessons_on_warranty_approved: true,
    generate_lessons_on_dlp_close: false,
    require_handover_complete_before_warranty: true,
    handover_requires_om_acceptance: true,
    handover_requires_hoto: true,
    require_as_built_approved_before_warranty: true,
    require_lessons_before_dlp_close: true,
    lessons_must_be_approved: true,
    lessons_mandatory: true,
    block_on_open_critical_ncr: true,
    warranty_months: 12,
    warranty_start_basis: 'PAC',
  },
};

export interface MeetingActionFacts {
  status: string;
  item_kind: string;
  extracted: boolean;
  confirmed_by: string | null;
  task_id: string | null;
  title: string | null;
  owner_id: string | null;
  owner_active: boolean;
  due_at: string | null;
  site_id: string | null;
  task_def_configured: boolean;
}

export type MeetingTaskDecision =
  | { decision: 'off' }
  | { decision: 'skip'; reason: string }
  | { decision: 'escalate'; reason: string }
  | { decision: 'create'; due_defaulted: boolean };

/** The one decision the Outbox handler makes for a Connect action item. */
export function meetingTaskDecision(
  settings: ChainSettings,
  facts: MeetingActionFacts,
): MeetingTaskDecision {
  const ma = settings.meeting_actions;
  if (!settings.enabled || !ma.enabled) return { decision: 'off' };
  if (facts.status !== 'open' || facts.item_kind !== 'action') {
    return { decision: 'skip', reason: 'not_confirmed_open_action' };
  }
  // HITL: an AI proposal creates nothing until a human confirms it.
  if (facts.extracted && !facts.confirmed_by) {
    return { decision: 'skip', reason: 'ai_proposal_awaiting_human_confirm' };
  }
  if (facts.extracted && !ma.create_task_on_confirm) return { decision: 'skip', reason: 'confirm_off' };
  if (!facts.extracted && !ma.create_task_on_manual_add) return { decision: 'skip', reason: 'manual_add_off' };
  if (facts.task_id) return { decision: 'skip', reason: 'already_linked' };
  if (!facts.title?.trim()) return { decision: 'escalate', reason: 'missing_title' };
  if (!facts.owner_id || !facts.owner_active) {
    if (ma.require_owner || ma.missing_owner_policy !== 'escalate') {
      return { decision: 'escalate', reason: 'missing_owner' };
    }
    return { decision: 'escalate', reason: 'missing_owner' };
  }
  let dueDefaulted = false;
  if (!facts.due_at) {
    if (ma.require_due || ma.missing_due_policy !== 'default') {
      return { decision: 'escalate', reason: 'missing_due' };
    }
    dueDefaulted = true;
  }
  if (!facts.site_id) return { decision: 'escalate', reason: 'missing_site' };
  if (!facts.task_def_configured) return { decision: 'escalate', reason: 'missing_task_definition' };
  return { decision: 'create', due_defaulted: dueDefaulted };
}

export interface HandoverFacts {
  handover_approved: boolean;
  om_acceptance_date: string | null;
  hoto_package_actual_date: string | null;
  as_built_approved: boolean;
  lessons_exists: boolean;
  lessons_approved: boolean;
  /** Folded #4446 Handover-gate facts. */
  om_checklist?: string | null;
  na_reason?: string | null;
  open_critical_ncr?: boolean;
}

/** Handover gate (folded #4446): reasons As-Built generation is refused
 * for an approved handover; empty means the gate passes. The approval
 * itself is never blocked. */
export function handoverGateReasons(settings: ChainSettings, facts: HandoverFacts): string[] {
  const hc = settings.handover_chain;
  const reasons: string[] = [];
  if (hc.handover_requires_om_acceptance && !facts.om_acceptance_date) {
    reasons.push('om_acceptance_date_missing');
  }
  if (hc.handover_requires_hoto && !facts.hoto_package_actual_date) {
    reasons.push('hoto_package_date_missing');
  }
  if ((facts.om_checklist ?? '').trim().toLowerCase() === 'n/a' && !facts.na_reason?.trim()) {
    reasons.push('om_na_reason_missing');
  }
  if (hc.block_on_open_critical_ncr && facts.open_critical_ncr) {
    reasons.push('open_critical_ncr');
  }
  return reasons;
}

/** Lessons draft at warranty approval: mandatory lessons cannot be
 * switched off by generate_lessons_on_warranty_approved (folded #4446). */
export function lessonsGeneratedOnWarrantyApproved(settings: ChainSettings): boolean {
  const hc = settings.handover_chain;
  return hc.generate_lessons_on_warranty_approved || hc.lessons_mandatory;
}

export function handoverComplete(settings: ChainSettings, facts: HandoverFacts): boolean {
  const hc = settings.handover_chain;
  if (!facts.handover_approved) return false;
  if (hc.handover_requires_om_acceptance && !facts.om_acceptance_date) return false;
  if (hc.handover_requires_hoto && !facts.hoto_package_actual_date) return false;
  return true;
}

/** May Warranty/DLP open for this site under the current settings? */
export function warrantyMayOpen(
  settings: ChainSettings,
  facts: HandoverFacts,
): { allowed: boolean; reason?: string } {
  const hc = settings.handover_chain;
  if (!settings.enabled || !hc.enabled) return { allowed: true };
  if (hc.require_handover_complete_before_warranty && !handoverComplete(settings, facts)) {
    return { allowed: false, reason: 'handover_incomplete' };
  }
  if (hc.require_as_built_approved_before_warranty && !facts.as_built_approved) {
    return { allowed: false, reason: 'as_built_not_approved' };
  }
  return { allowed: true };
}

/** May DLP close (fac_date) under the current settings? */
export function dlpMayClose(
  settings: ChainSettings,
  facts: HandoverFacts,
): { allowed: boolean; reason?: string } {
  const hc = settings.handover_chain;
  if (!settings.enabled || !hc.enabled) return { allowed: true };
  if (!hc.require_lessons_before_dlp_close) return { allowed: true };
  if (!facts.lessons_exists) return { allowed: false, reason: 'lessons_missing' };
  if (hc.lessons_must_be_approved && !facts.lessons_approved) {
    return { allowed: false, reason: 'lessons_not_approved' };
  }
  return { allowed: true };
}

/** A settings combination whose gate can never be satisfied is refused. */
export function chainSettingsProblem(settings: ChainSettings): string | null {
  const hc = settings.handover_chain;
  if (
    hc.require_lessons_before_dlp_close &&
    hc.lessons_must_be_approved &&
    !hc.generate_lessons_on_warranty_approved &&
    !hc.lessons_mandatory &&
    hc.generate_lessons_on_dlp_close
  ) {
    return 'Approved lessons are required before DLP close, so lessons must be generated at warranty approval, not only at close.';
  }
  return null;
}

/** A blocked/skipped/escalated/parked chain outcome is recoverable:
 * the Outbox row stays pending (parked) and is re-opened when the
 * blocking fact is fixed (date corrected, critical NCR closed,
 * settings enabled, source record updated) or replayed by an admin.
 * Only a genuinely completed step is a duplicate / already_done. */
export function chainOutcomeIsRecoverable(result: {
  status?: string; blocked?: unknown; skipped?: unknown;
} | null | undefined): boolean {
  if (!result) return false;
  return ['blocked', 'skipped', 'escalated', 'parked'].includes(result.status ?? '')
    || result.blocked !== undefined || result.skipped !== undefined;
}

/** Tower gate (999998 policy): the chain drain is suppressed
 * fail-closed while the tower master or the automation_flows engine
 * is off, or the tower settings are unreadable. */
export function chainTowerSuppressed(tower: {
  enabled?: boolean; automation_flows_enabled?: boolean; readable?: boolean;
}): boolean {
  return tower.readable === false || tower.enabled === false
    || tower.automation_flows_enabled === false;
}

/** Dedupe keys: one occurrence, one Outbox row, one created record/task. */
export const chainDedupe = {
  connectAction: (actionId: string) => `meeting-action:${actionId}`,
  registerAction: (recordId: string, rowId: string) =>
    `meeting-register-action:${recordId}:${rowId}`,
  handoverStep: (registerKey: string, entityId: string, event: string) =>
    `handover-chain:${registerKey}:${entityId}:${event}`,
};
