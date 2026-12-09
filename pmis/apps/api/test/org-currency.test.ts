import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyOrgCurrency, isCurrencyCode, ORG_CURRENCY_DEFAULT, orgCurrency, resetOrgCurrency } from '../src/org-currency/org-currency';
import { orgCurrencyPutSchema } from '../src/org-currency/org-currency.schema';

/** Settings deep review item 19 (migration 2779): the organisation currency. Pure checks, no database. */
const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '2779_org_currency', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '2779_org_currency.sql'), 'utf8');

describe('organisation currency', () => {
  afterEach(() => resetOrgCurrency());

  it('the default is the former literal and the SQL default and mirror match', () => {
    expect(ORG_CURRENCY_DEFAULT).toBe('LYD');
    expect(orgCurrency()).toEqual({ code: 'LYD', symbol_position: 'locale' });
    expect(sql).toContain("coalesce(s.value ->> 'code', 'LYD')");
    expect(sql).toContain("coalesce(s.value ->> 'symbol_position', 'locale')");
    expect(mirror).toBe(sql);
    // guarded like 0294 and 1497: three triggers on org.currency, so a direct write is refused
    expect(sql).toContain("CREATE TRIGGER b_settings_org_currency BEFORE INSERT ON settings");
    expect(sql).toContain("WHEN (OLD.key = 'org.currency' OR NEW.key = 'org.currency') EXECUTE FUNCTION settings_guarded_keys()");
    expect(sql).toContain("CREATE TRIGGER b_settings_org_currency_delete BEFORE DELETE ON settings");
  });

  it('takes a valid value, ignores an invalid one, and resets', () => {
    applyOrgCurrency('USD', 'after');
    expect(orgCurrency()).toEqual({ code: 'USD', symbol_position: 'after' });
    applyOrgCurrency('usd', 'middle');
    expect(orgCurrency()).toEqual({ code: 'LYD', symbol_position: 'locale' });
    expect(isCurrencyCode('EUR')).toBe(true);
    expect(isCurrencyCode('EURO')).toBe(false);
  });

  it('the PUT body is strict', () => {
    const ok = { reason: 'Because', code: 'USD', symbol_position: 'before' };
    expect(orgCurrencyPutSchema.safeParse(ok).success).toBe(true);
    expect(orgCurrencyPutSchema.safeParse({ ...ok, symbol_position: 'middle' }).success).toBe(false);
    expect(orgCurrencyPutSchema.safeParse({ ...ok, code: 'US' }).success).toBe(false);
    expect(orgCurrencyPutSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});
