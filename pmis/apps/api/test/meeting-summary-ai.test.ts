import { describe, expect, it } from 'vitest';
import { meetingSummaryPrompt, parseMeetingSummary } from '../src/connect-advanced/meeting-summary';

describe('real AI meeting summary (package 25)', () => {
  it('prompt carries the transcript and asks for summary/decisions/actions', () => {
    const p = meetingSummaryPrompt('Ali: we decided to ship.\nSara: action: call vendor.');
    expect(p).toContain('we decided to ship');
    expect(p.toLowerCase()).toContain('decisions');
  });
  it('parses the model JSON, caps lengths, drops junk', () => {
    const out = parseMeetingSummary('```json\n{"summary":"S","decisions":["D1",5,"D2"],"actions":["A1"]}\n```');
    expect(out).toEqual({ summary: 'S', decisions: ['D1', 'D2'], actions: ['A1'] });
  });
  it('plain text becomes the summary, never a fake structure', () => {
    expect(parseMeetingSummary('Just a summary.')).toEqual({ summary: 'Just a summary.', decisions: [], actions: [] });
    expect(parseMeetingSummary('   ')).toBeNull();
    expect(parseMeetingSummary('{"summary":"","decisions":["D"],"actions":[]}')).toBeNull();
  });
});
