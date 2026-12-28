import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import ar from './ar.json';
import en from './en.json';

/**
 * Item 26 guard: no raw translation key may surface on the ERP / Jira /
 * SharePoint integration screens. missingKeys.test.ts only sees literal
 * t('a.b') calls; this covers the keys those screens build dynamically
 * (field labels, secret-part labels, enum suffixes) plus the register-link
 * ERP settings key, in both catalogues.
 */
type Tree = Record<string, unknown>;
const get = (tree: Tree, key: string): unknown =>
  key.split('.').reduce<unknown>((o, p) => (o && typeof o === 'object' ? (o as Tree)[p] : undefined), tree);

const external = readFileSync(join(__dirname, '..', 'pages', 'settings', 'ExternalIntegrations.tsx'), 'utf8');

/** Every dotted label in KIND_FIELDS / option lists, e.g. label: 'extint.base_url'. */
const labelKeys = [...external.matchAll(/label:\s*'([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)'/g)].map((m) => m[1]!);
/** Secret-part labels are rendered as t(`extint.${key}`) from SECRET_PARTS. */
const secretBlock = external.match(/const SECRET_PARTS[^=]*=\s*\{([\s\S]*?)\n\};/)?.[1] ?? '';
const secretKeys = [...secretBlock.matchAll(/'([a-z0-9_]+)'/g)]
  .map((m) => m[1]!)
  .filter((k) => !['jira', 'teams', 'slack', 'zoom', 'google_meet'].includes(k))
  .map((k) => `extint.${k}`);

const dynamicKeys = [
  // Register-link ERP settings (RegisterLinksPanel) and its sibling labels.
  'integration.erp_link_settings',
  'integration.erp_link_no_clear',
  'integration.erp_link_resolve_external',
  // ERP / Jira / SharePoint kinds and descriptions.
  ...['erp', 'jira', 'sharepoint'].flatMap((k) => [`extint.kind_${k}`, `extint.desc_${k}`]),
  // Enum suffixes built as t(`integration.<prefix>_${value}`) / extint equivalents.
  ...['in', 'out', 'both'].map((v) => `integration.dir_${v}`),
  ...['inbound', 'outbound', 'two_way'].map((v) => `extint.dir_${v}`),
  ...['manual', 'external_wins', 'local_wins'].map((v) => `extint.cp_${v}`),
  ...['bearer', 'api_key', 'basic', 'none'].map((v) => `extint.auth_${v}`),
  ...['healthy', 'degraded', 'failing', 'not_configured', 'off', 'unknown'].map((v) => `extint.health_${v}`),
  ...['task', 'record', 'site', 'contractor', 'invoice', 'document', 'decision', 'meeting'].map((v) => `extint.ent_${v}`),
  ...['global', 'gcc', 'gcc_high', 'dod', 'china', 'us_gov'].map((v) => `extint.cloud_${v}`),
  ...['anonymous', 'organization', 'users'].map((v) => `extint.scope_${v}`),
  ...['view', 'edit', 'embed'].map((v) => `extint.share_${v}`),
  ...['one_many', 'many_one', 'parent_child'].map((v) => `integration.link_type_${v}`),
  ...['report', 'refuse'].map((v) => `integration.integrity_${v}`),
  ...['rest', 'webhook', 'file_sftp', 'folder', 'email'].map((v) => `integration.channel_${v}`),
  ...['ok', 'failing', 'off', 'never'].map((v) => `integration.status_${v}`),
  ...['pull', 'push', 'reconciliation', 'health'].map((v) => `integration.kind_${v}`),
  ...['erp_wins', 'system_wins'].flatMap((v) => [`integration.res_${v}`, `integration.res_${v}_hint`]),
];

describe('integration i18n keys (ERP/Jira/SharePoint)', () => {
  it('every dynamic and label key exists translated in en and ar, never raw', () => {
    const keys = [...new Set([...labelKeys, ...secretKeys, ...dynamicKeys])];
    expect(keys.length).toBeGreaterThan(100);
    const bad: string[] = [];
    for (const key of keys) {
      for (const [name, tree] of [['en', en], ['ar', ar]] as const) {
        const value = get(tree as Tree, key);
        if (typeof value !== 'string' || value === '' || value === key) bad.push(`${name}: ${key}`);
      }
    }
    expect(bad.sort()).toEqual([]);
  });

  it('integration.erp_link_settings is translated in both languages', () => {
    expect(get(en as Tree, 'integration.erp_link_settings')).toBe('ERP link settings');
    expect(get(ar as Tree, 'integration.erp_link_settings')).toBe('إعدادات رابط النظام الخارجي');
  });
});
