/**
 * QAL-08 / QAL-19 / QAL-22 / QAL-24 / QAL-25 / QAL-28 — Ask quick-access
 * layer rules. One shared component, one composition (section 10.5 of the
 * AI/Ask design); these pure functions are the single place the rules live
 * so no centre grows its own variant.
 */

export interface AskReturnContext {
  centre: string;
  screen: string;
  recordId?: string;
  sessionId: string;
}

export interface AskNotification {
  kind: 'result' | 'approval';
  context: AskReturnContext;
  /** Approvals must carry the full Diff and record count, never a blind card. */
  diffSummary?: string;
  affectedRecords?: number;
}

export type AskNotificationVerdict =
  | { deliverable: true; openTarget: AskReturnContext; channels: Array<'notification_centre' | 'connect'> }
  | { deliverable: false; reason: 'approval_without_diff' | 'approval_without_record_count' };

/**
 * QAL-08: results and approvals return to their original context through
 * the unified notification centre and Connect; an approval notification
 * that does not show the full Diff is not deliverable.
 */
export function askNotificationRoute(n: AskNotification): AskNotificationVerdict {
  if (n.kind === 'approval') {
    if (!n.diffSummary || n.diffSummary.trim().length === 0) {
      return { deliverable: false, reason: 'approval_without_diff' };
    }
    if (n.affectedRecords === undefined || n.affectedRecords < 0) {
      return { deliverable: false, reason: 'approval_without_record_count' };
    }
  }
  return { deliverable: true, openTarget: n.context, channels: ['notification_centre', 'connect'] };
}

export interface FloatingAskInput {
  surface: 'mobile' | 'connect' | 'field' | 'narrow_web' | 'wide_web';
  /** Another primary floating action already occupies the screen. */
  hasPrimaryFloatingAction: boolean;
  /** Ask already lives in the bottom navigation. */
  hasBottomNavAsk: boolean;
  /** Editing form or map: a floating entry would block work. */
  isEditingFormOrMap: boolean;
  /** Admin setting allows the restricted floating entry. */
  floatingAllowedBySettings: boolean;
  keyboardOpen: boolean;
  dialogOpen: boolean;
  scrollingDown: boolean;
}

export interface FloatingAskVerdict {
  show: boolean;
  state: 'expanded_pill' | 'shrunk' | 'hidden';
  reason?: string;
  /** QAL-19 geometry: 48px pill, 16px from inline-end, above nav/safe-area. */
  pillHeightPx: 48;
  inlineEndOffsetPx: 16;
  /** Reserved bottom padding so the pill never covers the last row. */
  reservedBottomPaddingPx: number;
  freeDrag: false;
  maxFloatingPerScreen: 1;
}

/** QAL-19: the restricted floating Ask entry, and only where allowed. */
export function floatingAskVerdict(input: FloatingAskInput): FloatingAskVerdict {
  const base = {
    pillHeightPx: 48 as const,
    inlineEndOffsetPx: 16 as const,
    reservedBottomPaddingPx: 72,
    freeDrag: false as const,
    maxFloatingPerScreen: 1 as const,
  };
  if (input.surface === 'wide_web') return { ...base, show: false, state: 'hidden', reason: 'no_floating_on_wide_web' };
  if (!input.floatingAllowedBySettings) return { ...base, show: false, state: 'hidden', reason: 'disabled_by_settings' };
  if (input.hasPrimaryFloatingAction) return { ...base, show: false, state: 'hidden', reason: 'primary_floating_action_present' };
  if (input.hasBottomNavAsk) return { ...base, show: false, state: 'hidden', reason: 'ask_in_bottom_navigation' };
  if (input.isEditingFormOrMap) return { ...base, show: false, state: 'hidden', reason: 'editing_form_or_map' };
  if (input.keyboardOpen || input.dialogOpen) return { ...base, show: false, state: 'hidden', reason: 'keyboard_or_dialog_open' };
  if (input.scrollingDown) return { ...base, show: true, state: 'shrunk' };
  return { ...base, show: true, state: 'expanded_pill' };
}

export interface MotionPreference {
  systemPrefersReducedMotion: boolean;
  appReducedMotion: boolean;
}

export interface AskMotion {
  transitionMs: number;
  slide: boolean;
  pulse: boolean;
  flash: boolean;
  /** A system change applies immediately, without reload. */
  appliesImmediately: true;
}

/** QAL-22: light 160–220ms motion only; reduced motion means fade ≤80ms. */
export function askMotion(pref: MotionPreference): AskMotion {
  if (pref.systemPrefersReducedMotion || pref.appReducedMotion) {
    return { transitionMs: 80, slide: false, pulse: false, flash: false, appliesImmediately: true };
  }
  return { transitionMs: 190, slide: true, pulse: false, flash: false, appliesImmediately: true };
}

export interface AskSuggestion {
  id: string;
  label: string;
  requiredPermission: string | null;
}

/**
 * QAL-24: suggestions are local templates filtered by the user's
 * permissions — no AI request and no data request before a real question.
 */
export function localAskSuggestions(
  templates: AskSuggestion[],
  userPermissions: string[],
  maxSuggestions = 4,
): AskSuggestion[] {
  const allowed = new Set(userPermissions);
  return templates
    .filter((t) => t.requiredPermission === null || allowed.has(t.requiredPermission))
    .slice(0, Math.max(0, Math.min(4, maxSuggestions)));
}

export interface AskLoadPlan {
  /** Panel code loads lazily on first intent to open, never on page load. */
  loadPanel: 'on_first_open_intent';
  /** No AI/data request is fired before the user actually asks. */
  requestBeforeQuestion: false;
  /** Cancelling stops the expensive background work, and says so. */
  cancelStopsBackgroundWork: true;
  cancelAnnounced: true;
}

export function askLoadPlan(): AskLoadPlan {
  return {
    loadPanel: 'on_first_open_intent',
    requestBeforeQuestion: false,
    cancelStopsBackgroundWork: true,
    cancelAnnounced: true,
  };
}

export interface AskUsageEvent {
  type: 'open' | 'close' | 'blocked' | 'answer_shown';
  surface: string;
  openLatencyMs?: number;
  /** Question content must never enter usage analytics (QAL-25). */
  questionText?: string;
}

export interface AskUsageAggregate {
  opens: number;
  closes: number;
  blocked: number;
  answersShown: number;
  bySurface: Record<string, number>;
  medianOpenLatencyMs: number | null;
  retentionDays: number;
  containsQuestionContent: false;
}

/** QAL-25: aggregate usage only — counts, surface, latency; never content. */
export function aggregateAskUsage(events: AskUsageEvent[], retentionDays = 90): AskUsageAggregate {
  const agg: AskUsageAggregate = {
    opens: 0,
    closes: 0,
    blocked: 0,
    answersShown: 0,
    bySurface: {},
    medianOpenLatencyMs: null,
    retentionDays,
    containsQuestionContent: false,
  };
  const latencies: number[] = [];
  for (const e of events) {
    if (e.type === 'open') agg.opens++;
    else if (e.type === 'close') agg.closes++;
    else if (e.type === 'blocked') agg.blocked++;
    else agg.answersShown++;
    agg.bySurface[e.surface] = (agg.bySurface[e.surface] ?? 0) + 1;
    if (typeof e.openLatencyMs === 'number') latencies.push(e.openLatencyMs);
    // e.questionText is deliberately dropped here and never aggregated.
  }
  if (latencies.length > 0) {
    const sorted = [...latencies].sort((a, b) => a - b);
    agg.medianOpenLatencyMs = sorted[Math.floor(sorted.length / 2)];
  }
  return agg;
}

/**
 * QAL-28: there is exactly one Ask composition. Any future change edits
 * this registry and bumps the version; a parallel composition is refused.
 */
export const ASK_COMPOSITION = {
  version: 1,
  wideWeb: ['header_button', 'one_contextual_action', 'anchored_panel', 'command_bar'] as const,
  mobile: ['one_entry_floating_or_nav', 'bottom_sheet'] as const,
  floatingOnWideWeb: false as const,
};

export function registerAskComposition(candidate: { version: number; parallelSection: boolean }): {
  accepted: boolean;
  reason?: 'parallel_composition_forbidden' | 'version_must_increase';
} {
  if (candidate.parallelSection) return { accepted: false, reason: 'parallel_composition_forbidden' };
  if (candidate.version <= ASK_COMPOSITION.version) return { accepted: false, reason: 'version_must_increase' };
  return { accepted: true };
}
