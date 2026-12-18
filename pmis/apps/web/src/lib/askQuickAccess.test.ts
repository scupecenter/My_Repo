import { describe, expect, it } from 'vitest';
import {
  ASK_COMPOSITION,
  aggregateAskUsage,
  askLoadPlan,
  askMotion,
  askNotificationRoute,
  floatingAskVerdict,
  localAskSuggestions,
  registerAskComposition,
} from './askQuickAccess';

const ctx = { centre: 'reports', screen: 'report', recordId: 'r1', sessionId: 's1' };

describe('QAL-08 results/approvals return to original context', () => {
  it('routes results to notification centre and Connect with context', () => {
    expect(askNotificationRoute({ kind: 'result', context: ctx })).toMatchObject({
      deliverable: true,
      openTarget: ctx,
      channels: ['notification_centre', 'connect'],
    });
  });
  it('refuses a blind approval card without Diff or record count', () => {
    expect(askNotificationRoute({ kind: 'approval', context: ctx })).toEqual({
      deliverable: false,
      reason: 'approval_without_diff',
    });
    expect(askNotificationRoute({ kind: 'approval', context: ctx, diffSummary: 'x: 1→2' })).toEqual({
      deliverable: false,
      reason: 'approval_without_record_count',
    });
    expect(
      askNotificationRoute({ kind: 'approval', context: ctx, diffSummary: 'x: 1→2', affectedRecords: 3 }).deliverable,
    ).toBe(true);
  });
});

describe('QAL-19 restricted floating Ask entry', () => {
  const ok = {
    surface: 'mobile' as const,
    hasPrimaryFloatingAction: false,
    hasBottomNavAsk: false,
    isEditingFormOrMap: false,
    floatingAllowedBySettings: true,
    keyboardOpen: false,
    dialogOpen: false,
    scrollingDown: false,
  };
  it('shows one 48px pill with reserved padding, no free drag', () => {
    expect(floatingAskVerdict(ok)).toMatchObject({
      show: true,
      state: 'expanded_pill',
      pillHeightPx: 48,
      inlineEndOffsetPx: 16,
      freeDrag: false,
      maxFloatingPerScreen: 1,
    });
    expect(floatingAskVerdict(ok).reservedBottomPaddingPx).toBeGreaterThan(48);
  });
  it('hides on wide web, with a primary FAB, bottom-nav Ask, editing, keyboard', () => {
    expect(floatingAskVerdict({ ...ok, surface: 'wide_web' }).show).toBe(false);
    expect(floatingAskVerdict({ ...ok, hasPrimaryFloatingAction: true }).reason).toBe('primary_floating_action_present');
    expect(floatingAskVerdict({ ...ok, hasBottomNavAsk: true }).show).toBe(false);
    expect(floatingAskVerdict({ ...ok, isEditingFormOrMap: true }).show).toBe(false);
    expect(floatingAskVerdict({ ...ok, keyboardOpen: true }).show).toBe(false);
    expect(floatingAskVerdict({ ...ok, floatingAllowedBySettings: false }).show).toBe(false);
    expect(floatingAskVerdict({ ...ok, scrollingDown: true }).state).toBe('shrunk');
  });
});

describe('QAL-22 reduced motion', () => {
  it('fades at most 80ms with no slide/pulse/flash when reduced', () => {
    for (const pref of [
      { systemPrefersReducedMotion: true, appReducedMotion: false },
      { systemPrefersReducedMotion: false, appReducedMotion: true },
    ]) {
      const m = askMotion(pref);
      expect(m.transitionMs).toBeLessThanOrEqual(80);
      expect(m).toMatchObject({ slide: false, pulse: false, flash: false, appliesImmediately: true });
    }
    const normal = askMotion({ systemPrefersReducedMotion: false, appReducedMotion: false });
    expect(normal.transitionMs).toBeGreaterThanOrEqual(160);
    expect(normal.transitionMs).toBeLessThanOrEqual(220);
    expect(normal.pulse).toBe(false);
  });
});

describe('QAL-24 lazy load, local suggestions, cancel', () => {
  it('loads on first intent and never requests before a question', () => {
    expect(askLoadPlan()).toMatchObject({
      loadPanel: 'on_first_open_intent',
      requestBeforeQuestion: false,
      cancelStopsBackgroundWork: true,
    });
  });
  it('filters local template suggestions by permission, capped at 4', () => {
    const templates = [
      { id: '1', label: 'a', requiredPermission: null },
      { id: '2', label: 'b', requiredPermission: 'finance.read' },
      { id: '3', label: 'c', requiredPermission: 'sites.read' },
      { id: '4', label: 'd', requiredPermission: null },
      { id: '5', label: 'e', requiredPermission: null },
      { id: '6', label: 'f', requiredPermission: null },
    ];
    expect(localAskSuggestions(templates, ['sites.read']).map((t) => t.id)).toEqual(['1', '3', '4', '5']);
  });
});

describe('QAL-25 aggregate usage analytics without question content', () => {
  it('counts opens/surfaces/latency and drops content', () => {
    const agg = aggregateAskUsage([
      { type: 'open', surface: 'reports', openLatencyMs: 100, questionText: 'secret question' },
      { type: 'open', surface: 'sites', openLatencyMs: 300 },
      { type: 'blocked', surface: 'sites' },
      { type: 'close', surface: 'reports' },
    ]);
    expect(agg).toMatchObject({ opens: 2, closes: 1, blocked: 1, containsQuestionContent: false });
    expect(agg.bySurface).toEqual({ reports: 2, sites: 2 });
    expect(JSON.stringify(agg)).not.toContain('secret question');
  });
});

describe('QAL-28 one composition only', () => {
  it('refuses a parallel composition and non-increasing versions', () => {
    expect(registerAskComposition({ version: 2, parallelSection: true })).toEqual({
      accepted: false,
      reason: 'parallel_composition_forbidden',
    });
    expect(registerAskComposition({ version: 1, parallelSection: false }).accepted).toBe(false);
    expect(registerAskComposition({ version: 2, parallelSection: false }).accepted).toBe(true);
    expect(ASK_COMPOSITION.floatingOnWideWeb).toBe(false);
  });
});
