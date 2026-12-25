import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clarificationFor, isFollowUp, queryPlan, quickActions, stateOf, tableAndChart } from '../src/ask/ask-bundle';
import { ASK_EXPERIENCE_DEFAULTS, ASK_EXTENSIONS_DEFAULTS, normalizeExperience, normalizeExtensions } from '../src/ask/ask-extensions';

/**
 * Ask complete (9939; Master 8447-8653, carrier #1986): the one answer bundle,
 * clarification instead of guessing, follow-up state, per-surface visibility
 * defaults, writing/voice extensions off by default, and the single
 * integration point (AskService.answerQuestion/answerConnectThread behind the
 * one AiInterface; runFeature is called only from ai-interface.ts).
 */
describe('Ask complete bundle (9939)', () => {
  it('clarifies a bare count and a context-free follow-up, never a understood question', () => {
    expect(clarificationFor('how many?', 'none', null, null).needed).toBe(true);
    expect(clarificationFor('كم؟', 'none', null, null).options.length).toBeGreaterThan(0);
    expect(clarificationFor('what about last period?', 'none', null, null).reason).toBe('follow_up_without_context');
    expect(clarificationFor('how many sites in progress', 'count', null, null).needed).toBe(false);
    expect(isFollowUp('وماذا عن الفترة الماضية؟')).toBe(true);
  });
  it('shapes table and chart from computed output without recomputing', () => {
    const kpi = tableAndChart('kpi', { kpis: [{ code: 'sites_on_air', value: 42, unit: '%' }, { code: 'open_snags', value: null, unit: 'n' }] });
    expect(kpi.table?.rows).toEqual([['sites_on_air', 42, '%'], ['open_snags', null, 'n']]);
    expect(kpi.chart?.series).toEqual([{ label: 'sites_on_air', value: 42 }]);
    const digest = tableAndChart('digest', { digest: { items: [{ title: 'Weekly status missing', fires: 2 }] }, checks: [] });
    expect(digest.chart?.series[0]).toEqual({ label: 'Weekly status missing', value: 2 });
  });
  it('query plan and state carry surface, screen, selection and confirmation', () => {
    const ctx = { surface: 'tables', screen: '/sites', selection: [{ kind: 'site', id: 's1' }, { kind: 'site', id: 's2' }], period: '2026-W50', filters: { status: 'in_progress' } };
    const plan = queryPlan('model', 'sites in progress', ctx, true);
    expect(plan.requires_confirmation).toBe(true);
    expect(plan.selection_count).toBe(2);
    expect(plan.steps).toContain('await_confirmation');
    expect(stateOf('count', ctx, 'sites')).toMatchObject({ engine: 'count', selection_count: 2, surface: 'tables', period: '2026-W50' });
  });
  it('quick actions gate extension actions on their extension switches', () => {
    const off = quickActions('count', {}, 'en').map((a) => a.key);
    expect(off).toContain('compare_period');
    expect(off).not.toContain('report_from_chat');
    const on = quickActions('count', { report_from_chat: { enabled: true }, convert: { enabled: true }, save_share: { enabled: true }, writing: { enabled: true } }, 'ar').map((a) => a.key);
    expect(on).toEqual(expect.arrayContaining(['report_from_chat', 'convert_task', 'convert_decision', 'save_share', 'writing', 'open_sites']));
  });
  it('every Ask surface is visible by default once Ask is on; writing/voice stay off', () => {
    expect(Object.values(ASK_EXPERIENCE_DEFAULTS).every(Boolean)).toBe(true);
    expect(normalizeExperience({ reports: false }).reports).toBe(false);
    expect(normalizeExperience({ reports: false }).header).toBe(true);
    expect(ASK_EXTENSIONS_DEFAULTS.writing.enabled).toBe(false);
    expect(ASK_EXTENSIONS_DEFAULTS.voice.enabled).toBe(false);
    expect(normalizeExtensions({}).writing.modes).toContain('translate');
  });
  it('one integration point: AiService is reached only through ai-interface.ts', () => {
    const root = join(__dirname, '..', 'src', 'ask');
    for (const f of ['ask.service.ts', 'ask.controller.ts', 'ask-bundle.ts', 'ask-extensions.ts', 'ask-intents.ts', 'ask-model.ts']) {
      const src = readFileSync(join(root, f), 'utf8');
      // AiInterface.runFeature is the one door; AiService itself is never touched here.
      expect(src, f).not.toContain('AiService');
      expect(src, f).not.toMatch(/from ['"]\.\.\/ai\//);
    }
    const svc = readFileSync(join(root, 'ask.service.ts'), 'utf8');
    expect(svc).toContain('answerQuestion');
    expect(svc).toContain('answerConnectThread');
    const iface = readFileSync(join(root, 'ai-interface.ts'), 'utf8');
    expect(iface).toContain("f === 'ask' ? 'ask'");
    expect(iface).not.toContain("'nl_search'");
    expect(iface).toContain("'draft_text'");
  });
});
