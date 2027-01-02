import { describe, expect, it } from 'vitest';
import { PMO_COPILOT_TEMPLATES, assistantPrompt } from './pmoCommandCenter';

describe('PMO Assistant templates', () => {
  it('ships exactly the four proposal-only templates', () => {
    expect(PMO_COPILOT_TEMPLATES.map((t) => t.key)).toEqual([
      'steering_meeting', 'gate_evidence', 'delay_causes', 'portfolio_change_impact',
    ]);
    expect(PMO_COPILOT_TEMPLATES.map((t) => t.mode)).toEqual(['prepare', 'read', 'recommend', 'recommend']);
  });
  it('forbids writing, approving, executing and sending in both languages', () => {
    for (const template of PMO_COPILOT_TEMPLATES) {
      expect(assistantPrompt(template, 'en', 'PRJ-1')).toContain('Writing, approving, executing and sending are forbidden');
      expect(assistantPrompt(template, 'ar', 'PRJ-1')).toContain('ممنوع الكتابة والاعتماد والتنفيذ والإرسال');
      expect(assistantPrompt(template, 'en', 'PRJ-1')).toContain('Focus: PRJ-1');
    }
  });
});
