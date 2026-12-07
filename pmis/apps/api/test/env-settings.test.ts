import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ENV_SETTINGS, envSettingsList } from '../src/settings/env-settings';

/** Settings deep review item 13 (contract 0.15.3271): the environment settings list. Pure checks, no database. */
const configSrc = readFileSync(join(__dirname, '..', 'src', 'config', 'config.ts'), 'utf8');

describe('environment settings catalogue', () => {
  it('has no duplicate names and every name is a SCREAMING_CASE env var', () => {
    const names = ENV_SETTINGS.map((d) => d.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n).toMatch(/^[A-Z][A-Z0-9_]*$/);
  });

  it('covers every name of the config schema', () => {
    const listed = new Set(ENV_SETTINGS.map((d) => d.name));
    const schemaNames = [...configSrc.matchAll(/^ {2}([A-Z][A-Z0-9_]*): z\./gm)].map((m) => m[1]!);
    expect(schemaNames.length).toBeGreaterThan(0);
    for (const n of schemaNames) expect(listed, n).toContain(n);
  });

  it('marks exactly the required names of the config schema as required', () => {
    const required = new Set(ENV_SETTINGS.filter((d) => d.required).map((d) => d.name));
    expect(required).toEqual(new Set(['DATABASE_URL', 'LOG_HMAC_KEY', 'TOTP_ENC_KEY', 'PMIS_CONTEXT_KEY', 'FILE_ENC_KEY']));
  });

  it('reports set or not set from the environment, never a value', () => {
    const items = envSettingsList({ DATABASE_URL: 'postgres://u:p@h/db', SMTP_HOST: '', SMTP_PORT: '587' } as NodeJS.ProcessEnv);
    const byName = new Map(items.map((i) => [i.name, i]));
    expect(byName.get('DATABASE_URL')!.set).toBe(true);
    expect(byName.get('SMTP_HOST')!.set).toBe(false);
    expect(byName.get('SMTP_PORT')!.set).toBe(true);
    expect(JSON.stringify(items)).not.toContain('postgres://');
  });
});
