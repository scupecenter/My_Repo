import { describe, expect, it } from 'vitest';
import { formatGroupValue, type GroupValue } from './settingsLiveValues';

/** C2-7: the card line for each live value kind, and a dash (null) when there is no value to show. */
const t = (k: string, o?: Record<string, unknown>) =>
  Object.entries(o ?? {}).reduce((s, [key, v]) => s.replaceAll(`{{${key}}}`, String(v)), k);

describe('formatGroupValue', () => {
  it('renders every kind', () => {
    const cases: [GroupValue, string][] = [
      [{ kind: 'expiry_registers', on: 3, total: 5 }, 'settingsLive.expiry_registers'],
      [{ kind: 'retention_days', security_log_days: 365, system_log_days: 180 }, 'settingsLive.retention_days'],
      [{ kind: 'ui_sections', count: 12 }, 'settingsLive.ui_sections'],
      [{ kind: 'registers_enabled', count: 9 }, 'settingsLive.registers_enabled'],
      [{ kind: 'active_users', count: 42 }, 'settingsLive.active_users'],
      [{ kind: 'settings_keys', global: 120, scoped: 7 }, 'settingsLive.settings_keys'],
      [{ kind: 'identity_brand', brand: 'Acme' }, 'settingsLive.identity_brand'],
      [{ kind: 'mail_kinds', enabled: true, kinds_on: 4, kinds_total: 6 }, 'settingsLive.mail_kinds_on'],
      [{ kind: 'mail_kinds', enabled: false, kinds_on: 0, kinds_total: 6 }, 'settingsLive.mail_kinds_off'],
      [{ kind: 'sla_rule_sets', total: 8, published: 5 }, 'settingsLive.sla_rule_sets'],
      [{ kind: 'workflow_versions', count: 3 }, 'settingsLive.workflow_versions'],
      [{ kind: 'document_types', total: 11, needs_review: 2 }, 'settingsLive.document_types'],
    ];
    for (const [value, prefix] of cases) {
      const line = formatGroupValue(t, value);
      expect(line).not.toBeNull();
      expect(line!.startsWith(prefix)).toBe(true);
    }
  });

  it('shows no line when the value is hidden', () => {
    expect(formatGroupValue(t, null)).toBeNull();
  });
});
