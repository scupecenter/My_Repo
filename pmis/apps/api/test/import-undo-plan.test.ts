import { describe, expect, it } from 'vitest';
import { planStep } from '../src/templates/import-undo.service';

/** DI-14 step 1: the rule that says what undoing one imported row would do. */
const base = { action: 'update', eff_decision: 'approved', record_state: 'approved', register_record_id: 'r1', task_instance_id: null, site_draft_id: null, task_submitted_at: null, has_old: true, changed: false };

describe('import undo plan rule', () => {
  it('rows that never entered or are already out need nothing', () => {
    expect(planStep({ ...base, action: 'error' }).plan).toBe('none');
    expect(planStep({ ...base, action: 'unchanged' }).plan).toBe('none');
    expect(planStep({ ...base, eff_decision: 'rejected' }).plan).toBe('none');
    expect(planStep({ ...base, record_state: 'voided', eff_decision: 'pending' }).plan).toBe('none');
  });
  it('staged rows are discarded with the batch', () => {
    expect(planStep({ ...base, eff_decision: 'pending', record_state: null, register_record_id: null }).plan).toBe('discard_staged');
  });
  it('rows in review are withdrawn through the flow', () => {
    expect(planStep({ ...base, eff_decision: 'pending', record_state: 'entry' }).plan).toBe('withdraw');
  });
  it('approved updates are restored by a reviewed change, creates are retired, changed rows are skipped', () => {
    expect(planStep(base).plan).toBe('restore');
    expect(planStep({ ...base, action: 'create' }).plan).toBe('retire');
    expect(planStep({ ...base, changed: true }).plan).toBe('skip_changed');
    expect(planStep({ ...base, has_old: false }).plan).toBe('skip_changed');
  });
});
