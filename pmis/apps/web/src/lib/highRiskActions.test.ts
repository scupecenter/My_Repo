import { describe, expect, it } from 'vitest';
import { defaultCountdownForLevel, isHighRiskAction, resolveHighRiskAction, type HighRiskAction } from './highRiskActions';

const registry: HighRiskAction[] = [
  { action_key: 'settings.data_reset', risk_level: 'critical', countdown_seconds: 10, confirm_required: true, reason_required: true, step_up_required: true, title_en: 'Clear test data', title_ar: 'مسح بيانات التجربة' },
  { action_key: 'registers.record_void', risk_level: 'high', countdown_seconds: 5, confirm_required: true, reason_required: true, step_up_required: false, title_en: 'Void the record', title_ar: 'إلغاء السجل' },
  { action_key: 'settings.dlp_publish', risk_level: 'high', countdown_seconds: 0, confirm_required: false, reason_required: true, step_up_required: true, title_en: 'Publish', title_ar: 'نشر' },
];

describe('C2-8 high-risk registry helpers', () => {
  it('gives the per-level countdown default (critical 10, high 5)', () => {
    expect(defaultCountdownForLevel('critical')).toBe(10);
    expect(defaultCountdownForLevel('high')).toBe(5);
  });
  it('resolves a registered action and misses an unregistered one', () => {
    expect(resolveHighRiskAction(registry, 'settings.data_reset')?.risk_level).toBe('critical');
    expect(resolveHighRiskAction(registry, 'settings.unknown')).toBeUndefined();
    expect(resolveHighRiskAction(undefined, 'settings.data_reset')).toBeUndefined();
  });
  it('is high-risk only when registered and confirm required', () => {
    expect(isHighRiskAction(registry, 'settings.data_reset')).toBe(true);
    expect(isHighRiskAction(registry, 'registers.record_void')).toBe(true);
    // registered but confirm not required: the plain dialog is enough
    expect(isHighRiskAction(registry, 'settings.dlp_publish')).toBe(false);
    expect(isHighRiskAction(registry, 'settings.unknown')).toBe(false);
  });
});
