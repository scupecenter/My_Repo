import { describe, expect, it } from 'vitest';
import { scrubShareSnapshotObject } from '../src/dashboard/share-snapshot';

/**
 * Public share snapshot allowlist (999686 hardened by 999688): only enumerated
 * keys and declared report columns ride a public snapshot. An unknown key is
 * dropped even when its name looks harmless — the old denylist kept it.
 */
const off = { allowContacts: false, allowPrices: false };
const on = { allowContacts: true, allowPrices: true };

describe('share snapshot allowlist (999688)', () => {
  it('drops unknown keys however harmless they look, keeps the dashboard shape', () => {
    const out = scrubShareSnapshotObject(
      {
        headline: { sites_total: 10, progress_pct: 61.2, medical_record_no: 'M-1', gps_latitude: 32.1 },
        milestones: [{ code: 'MS1', name_en: 'Site Release', completed: 3, internal_note_xyz: 'x' }],
        top_late: [{ task_code: 'T1', task_name: 'Late task', site_code: 'S1', ask_url: '/ask' }],
        regions: [{ id: 3, name_en: 'Region 3', sites: 18, manager_name: 'Someone' }],
        owner_name: 'Someone',
        total_value: 123,
        edit_url: '/internal/edit',
      },
      off,
    );
    expect(out).toEqual({
      headline: { sites_total: 10, progress_pct: 61.2 },
      milestones: [{ code: 'MS1', name_en: 'Site Release', completed: 3 }],
      top_late: [{ task_code: 'T1', task_name: 'Late task', site_code: 'S1' }],
      regions: [{ id: 3, name_en: 'Region 3', sites: 18 }],
    });
  });

  it('a UUID id never rides; a numeric region id does', () => {
    const out = scrubShareSnapshotObject(
      { regions: [{ id: 3 }], items: [{ id: '0f8fad5b-d9cb-469f-a165-70867728950e', code: 'A' }] },
      off,
    );
    expect(JSON.stringify(out)).not.toContain('0f8fad5b');
    expect((out.regions as Record<string, unknown>[])[0]!.id).toBe(3);
  });

  it('report rows keep only declared columns; price/contact columns drop everywhere', () => {
    const snapshot = {
      key: 'sites_portfolio',
      title_en: 'Sites',
      columns: [
        { code: 'site_code', label_en: 'Site ID', label_ar: 'رقم الموقع', kind: 'text' },
        { code: 'unit_price', label_en: 'Price', label_ar: 'السعر', kind: 'number' },
        { code: 'contact_email', label_en: 'Email', label_ar: 'البريد', kind: 'text' },
        { code: 'company_id', label_en: 'Company', label_ar: 'الشركة', kind: 'text' },
      ],
      rows: [
        {
          site_code: 'S1', unit_price: 99, contact_email: 'a@example.test',
          company_id: '0f8fad5b-d9cb-469f-a165-70867728950e',
          id: '0f8fad5b-d9cb-469f-a165-70867728950e', undeclared_note: 'leak',
        },
      ],
      groups: [{ key: 'Region 3', label: 'Region 3', count: 1, sums: { unit_price: 99, site_code: 1 } }],
      totals: { count: 1, sums: { unit_price: 99 } },
      truncated: false,
    };
    const out = scrubShareSnapshotObject(snapshot, off);
    const text = JSON.stringify(out);
    expect(text).not.toMatch(/unit_price|contact_email|company_id|undeclared_note|0f8fad5b/);
    expect(out.columns).toEqual([
      { code: 'site_code', label_en: 'Site ID', label_ar: 'رقم الموقع', kind: 'text' },
    ]);
    expect(out.rows).toEqual([{ site_code: 'S1' }]);
    expect(out.totals).toEqual({ count: 1, sums: {} });
  });

  it('allow_prices / allow_contacts (setting AND link) admit their declared columns only', () => {
    const snapshot = {
      columns: [
        { code: 'site_code', label_en: 'Site', label_ar: 'الموقع', kind: 'text' },
        { code: 'unit_price', label_en: 'Price', label_ar: 'السعر', kind: 'number' },
        { code: 'contact_email', label_en: 'Email', label_ar: 'البريد', kind: 'text' },
      ],
      rows: [{ site_code: 'S1', unit_price: 99, contact_email: 'a@example.test', secret_note: 'x' }],
      owner_name: 'Someone',
      total_value: 123,
    };
    const out = scrubShareSnapshotObject(snapshot, on);
    expect(out.rows).toEqual([{ site_code: 'S1', unit_price: 99, contact_email: 'a@example.test' }]);
    expect(out.owner_name).toBe('Someone');
    expect(out.total_value).toBe(123);
    expect(JSON.stringify(out)).not.toContain('secret_note');
    // One category alone never admits the other.
    const pricesOnly = scrubShareSnapshotObject(snapshot, { allowContacts: false, allowPrices: true });
    expect(JSON.stringify(pricesOnly)).not.toMatch(/contact_email|owner_name/);
    expect(JSON.stringify(pricesOnly)).toContain('unit_price');
  });

  it('a declared sensitive column outside price/contact never rides, even allowed', () => {
    const out = scrubShareSnapshotObject(
      {
        columns: [
          { code: 'medical_record_no', label_en: 'Medical', kind: 'text' },
          { code: 'private_note', label_en: 'Note', kind: 'text' },
          { code: 'site_code', label_en: 'Site', kind: 'text' },
        ],
        rows: [{ medical_record_no: 'M-1', private_note: 'x', site_code: 'S1' }],
      },
      on,
    );
    expect(out.rows).toEqual([{ site_code: 'S1' }]);
    expect(JSON.stringify(out)).not.toMatch(/medical|private_note/);
  });

  it('caps depth, arrays and strings; non-finite numbers become null', () => {
    const deep: Record<string, unknown> = { headline: { sites_total: Number.NaN } };
    let cur = deep.headline as Record<string, unknown>;
    for (let i = 0; i < 20; i++) {
      cur.items = [{ code: `C${i}`, name_en: 'x'.repeat(30000) }];
      cur = (cur.items as Record<string, unknown>[])[0]!;
    }
    const out = scrubShareSnapshotObject(deep, off);
    expect((out.headline as Record<string, unknown>).sites_total).toBeNull();
    expect(JSON.stringify(out).length).toBeLessThan(30000);
  });
});
