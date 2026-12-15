import { describe, expect, it } from 'vitest';
import { AI_VISUAL_DEFAULTS, parseVisualReply, visualCostAllowed, visualPrompt } from '../src/ai/ai-visual';

/** ISDP-09 (12226): the pure draft pipeline against a fake provider reply - no model, no database. */
const checklist = [
  { code: 'antenna', label: 'Antenna mounted', expected: 'Two antennas visible' },
  { code: 'cable', label: 'Cable dressed', expected: 'No loose cable' },
];
const fakeProvider = async (): Promise<string> => JSON.stringify({
  summary: 'Antennas visible; cable run is not shown.',
  overall_confidence: 0.82,
  findings: [
    { code: 'antenna', status: 'pass', confidence: 0.9, evidence: 'Two antennas on the mast', note: '' },
    { code: 'cable', status: 'unclear', confidence: 0.4, evidence: 'Cable run outside the frame', note: 'Ask for a wider photo' },
  ],
});

describe('AI visual inspection draft parsing (fake provider)', () => {
  it('builds findings, diff, sources of confidence and never auto-accepts', async () => {
    const draft = parseVisualReply(await fakeProvider(), checklist, AI_VISUAL_DEFAULTS.min_confidence);
    expect(draft.auto_accepted).toBe(false);
    expect(draft.human_decision_required).toBe(true);
    expect(draft.diff).toEqual([
      { code: 'antenna', label: 'Antenna mounted', expected: 'Two antennas visible', observed: 'pass', confidence: 0.9, evidence: 'Two antennas on the mast' },
      { code: 'cable', label: 'Cable dressed', expected: 'No loose cable', observed: 'unclear', confidence: 0.4, evidence: 'Cable run outside the frame' },
    ]);
    expect(draft.low_confidence).toEqual(['cable']);
  });

  it('a missing checklist item reads unclear, never pass', () => {
    const draft = parseVisualReply(JSON.stringify({
      summary: 'One item only.', overall_confidence: 0.7,
      findings: [{ code: 'antenna', status: 'pass', confidence: 0.9, evidence: 'visible', note: '' }],
    }), checklist, 0.6);
    expect(draft.diff[1]).toMatchObject({ code: 'cable', observed: 'unclear', confidence: null });
  });

  it('a malformed reply is refused, never guessed into a draft', () => {
    expect(() => parseVisualReply('looks fine, accepted', checklist, 0.6)).toThrow();
    expect(() => parseVisualReply('{"summary":"x","overall_confidence":2,"findings":[]}', checklist, 0.6)).toThrow();
  });

  it('the prompt frames the model as an assistant, not a judge', () => {
    const p = visualPrompt(checklist, ['Site: ABC'], undefined);
    expect(p).toContain('You do NOT accept or reject the work');
    expect(p).toContain('antenna');
  });

  it('the cost cap gates before a call; zero means no cap', () => {
    expect(visualCostAllowed({ ...AI_VISUAL_DEFAULTS, daily_cost_cap: 0, cost_per_call: 5 }, 999)).toBe(true);
    expect(visualCostAllowed({ ...AI_VISUAL_DEFAULTS, daily_cost_cap: 10, cost_per_call: 5 }, 6)).toBe(false);
    expect(visualCostAllowed({ ...AI_VISUAL_DEFAULTS, daily_cost_cap: 10, cost_per_call: 5 }, 5)).toBe(true);
  });
});
