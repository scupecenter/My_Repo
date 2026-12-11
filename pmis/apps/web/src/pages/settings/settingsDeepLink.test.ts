import { describe, expect, it } from 'vitest';
import {
  buildSettingDeepLink,
  isPmoSettingKey,
  isSettingKey,
  parseSettingHash,
  settingCopyTestId,
  settingRowSelector,
} from './settingsDeepLink';

describe('setting deep links (C2-1)', () => {
  it('builds a link of one setting and of a section', () => {
    expect(buildSettingDeepLink('alerts', 'policy', 'notifications.policy')).toBe(
      '/admin/settings/alerts/policy#setting:notifications.policy',
    );
    expect(buildSettingDeepLink('alerts', 'policy')).toBe('/admin/settings/alerts/policy');
  });

  it('builds a PMO link with a pmo.* key', () => {
    expect(buildSettingDeepLink('pmo', 'evm', 'pmo.evm.thresholds')).toBe(
      '/admin/settings/pmo/evm#setting:pmo.evm.thresholds',
    );
    expect(isPmoSettingKey('pmo.evm.thresholds')).toBe(true);
    expect(isPmoSettingKey('notifications.policy')).toBe(false);
  });

  it('parses the hash of a deep link and refuses anything else', () => {
    expect(parseSettingHash('#setting:notifications.policy')).toBe('notifications.policy');
    expect(parseSettingHash('setting:tasks.idle_alert')).toBe('tasks.idle_alert');
    expect(parseSettingHash('#setting:')).toBeNull();
    expect(parseSettingHash('#setting:Bad Key')).toBeNull();
    expect(parseSettingHash('#section')).toBeNull();
    expect(parseSettingHash('')).toBeNull();
  });

  it('accepts stable keys and refuses labels and empty keys', () => {
    expect(isSettingKey('dashboard.settings')).toBe(true);
    expect(isSettingKey('pmo.type')).toBe(true);
    expect(isSettingKey('invitations.expiry_hours')).toBe(true);
    expect(isSettingKey('Notification policy')).toBe(false);
    expect(isSettingKey('')).toBe(false);
    expect(isSettingKey('1st')).toBe(false);
  });

  it('selects a row by its data-setting-key and names the copy button', () => {
    expect(settingRowSelector('notifications.policy')).toBe('[data-setting-key="notifications.policy"]');
    expect(settingCopyTestId('notifications.policy')).toBe('setting-copy-link-notifications-policy');
  });

  it('round-trips: a built link parses back to its key', () => {
    for (const key of ['notifications.policy', 'tasks.idle_alert', 'pmo.type', 'ui.features']) {
      const link = buildSettingDeepLink('alerts', 'policy', key);
      expect(parseSettingHash(new URL(link, 'https://example.invalid').hash)).toBe(key);
    }
  });
});
