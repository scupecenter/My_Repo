import { describe, expect, it } from 'vitest';
import {
  buildSettingDeepLink,
  deepLinkForSectionId,
  isPmoSettingKey,
  isSettingKey,
  parseSettingHash,
  sectionSettingKey,
  settingCopyTestId,
  settingRowSelector,
  withSettingHash,
} from './settingsDeepLink';

describe('setting deep links (C2-1)', () => {
  it('builds a link of one setting, of a section, and of a section-less tab', () => {
    expect(buildSettingDeepLink('alerts', 'policy', 'notifications.policy')).toBe(
      '/admin/settings/alerts/policy#setting:notifications.policy',
    );
    expect(buildSettingDeepLink('alerts', 'policy')).toBe('/admin/settings/alerts/policy#setting:alerts.policy');
    expect(buildSettingDeepLink('access', null)).toBe('/admin/settings/access#setting:access');
    expect(sectionSettingKey('data', 'pmo-type')).toBe('data.pmo-type');
    expect(deepLinkForSectionId('sla/rules')).toBe('/admin/settings/sla/rules#setting:sla.rules');
    expect(deepLinkForSectionId('identity')).toBe('/admin/settings/identity#setting:identity');
  });

  it('adds the section hash to a hub path and leaves other links untouched', () => {
    expect(withSettingHash('/admin/settings/data/pmo-type')).toBe('/admin/settings/data/pmo-type#setting:data.pmo-type');
    expect(withSettingHash('/admin/settings/registers/columns?register=grid_power')).toBe(
      '/admin/settings/registers/columns?register=grid_power#setting:registers.columns',
    );
    expect(withSettingHash('/admin/settings/alerts/policy#setting:notifications.policy')).toBe(
      '/admin/settings/alerts/policy#setting:notifications.policy',
    );
    expect(withSettingHash('/registers/issues')).toBe('/registers/issues');
  });

  it('builds a PMO link with a pmo.* key', () => {
    expect(buildSettingDeepLink('pmo', 'reports', 'pmo.reports.thresholds')).toBe(
      '/admin/settings/pmo/reports#setting:pmo.reports.thresholds',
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
