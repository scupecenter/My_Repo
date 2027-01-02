import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyConversationTurn, defaultConversationDefinition } from '../src/reports/report-conversation.rules';
import { diffDefinitions } from '../src/reports/report-custom.rules';

/** Contract 0.15.11721: conversational customized reports, clarification, diff. */
describe('report conversation rules (11721)', () => {
  it('builds over five turns: source, period, group, column/filter, formula, format/sort', () => {
    let def = defaultConversationDefinition('site_portfolio');
    const turns = [
      'Issues overview by state last 30 days',
      'add column site code filter state != closed',
      'formula done pct total',
      'chart conditional decimals 1 sort by done desc top 10',
      'template title: Issues by state',
    ];
    for (const message of turns) {
      const before = def;
      const turn = applyConversationTurn(def, message, new Date('2026-12-14T00:00:00Z'));
      expect(turn.clarifications).toEqual([]);
      expect(turn.changed).toBe(true);
      expect(diffDefinitions(before, turn.definition).length).toBeGreaterThan(0);
      def = turn.definition;
    }
    expect(def).toMatchObject({ report_key: 'issues_overview', group_by: 'state', kind: 'template', limit: 10 });
    expect(def.period).toEqual({ from: '2026-11-15', to: '2026-12-14' });
    expect(def.columns).toContain('site_code');
    expect(def.calculated_fields?.[0]).toMatchObject({ code: 'calc_done_total', op: 'pct' });
    expect(def.format).toMatchObject({ view: 'chart', conditional: true, decimals: 1 });
    expect(def.sort).toEqual({ column: 'done', dir: 'desc' });
  });
  it('Arabic dialogue and ambiguous correct-the-number clarification change nothing', () => {
    const def = defaultConversationDefinition('site_portfolio');
    const ar = applyConversationTurn(def, 'المشاكل حسب الحالة آخر 30 يومًا', new Date('2026-12-14T00:00:00Z'));
    expect(ar.definition.report_key).toBe('issues_overview');
    expect(ar.definition.group_by).toBe('state');
    const ambiguous = applyConversationTurn(ar.definition, 'صحح الرقم');
    expect(ambiguous.changed).toBe(false);
    expect(ambiguous.definition).toEqual(ar.definition);
    expect(ambiguous.clarifications[0]?.code).toBe('report_or_data');
    expect(ambiguous.clarifications[0]?.options.map((o) => o.value)).toEqual(['report', 'data']);
    const data = applyConversationTurn(ar.definition, 'صحح الرقم في البيانات المصدر');
    expect(data.data_change_intent).toBe(true);
    expect(data.changed).toBe(false);
  });
  it('asks clarification for recent period, all regions, metric and formula ambiguity', () => {
    const def = defaultConversationDefinition('site_portfolio');
    expect(applyConversationTurn(def, 'recent issues').clarifications.map((c) => c.code)).toContain('period');
    expect(applyConversationTurn(def, 'all regions').clarifications.map((c) => c.code)).toContain('scope');
    expect(applyConversationTurn(def, 'sum').clarifications.map((c) => c.code)).toContain('metric');
    expect(applyConversationTurn(def, 'add formula').clarifications.map((c) => c.code)).toContain('formula');
  });
  it('clarification option values are actionable; unknown turns clarify instead of guessing', () => {
    const def = defaultConversationDefinition('site_portfolio');
    const period = applyConversationTurn(def, 'last_30_days', new Date('2026-12-14T00:00:00Z'));
    expect(period.changed).toBe(true);
    expect(period.definition.period).toEqual({ from: '2026-11-15', to: '2026-12-14' });
    expect(applyConversationTurn(def, 'all').definition.period).toEqual({});
    expect(applyConversationTurn(def, 'count').definition.aggregations)
      .toEqual([{ column: 'count', fn: 'count' }]);
    const unknown = applyConversationTurn(def, 'blorp zanzibar');
    expect(unknown.changed).toBe(false);
    expect(unknown.clarifications[0]?.code).toBe('report');
    expect(unknown.definition).toEqual(def);
  });
  it('min/max aggregation, grouped view and column reorder by dialogue', () => {
    let def = defaultConversationDefinition('issues_overview');
    def = applyConversationTurn(def, 'add column site code').definition;
    def = applyConversationTurn(def, 'add column amount').definition;
    const moved = applyConversationTurn(def, 'move column amount first');
    expect(moved.definition.columns[0]).toBe('amount');
    const max = applyConversationTurn(moved.definition, 'maximum amount grouped view');
    expect(max.definition.aggregations).toEqual([{ column: 'amount', fn: 'max' }]);
    expect(max.definition.format.view).toBe('grouped');
  });
  it('migration and mirror are byte-identical with RLS door tables', () => {
    const a = readFileSync('prisma/migrations/202701021255_report_conversation/migration.sql', 'utf8');
    const b = readFileSync('../../db/sql/202701021255_report_conversation.sql', 'utf8');
    expect(a).toBe(b);
    expect(a).toContain('FORCE ROW LEVEL SECURITY');
    expect(a).toContain('report_conversation_turn');
  });
});
