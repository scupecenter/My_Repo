import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import type { RegisterDefinition, RegisterRecord } from '@/api/types';
import { CopyToSitesDialog } from './CopyToSitesDialog';

const mutate = vi.fn();
let result: unknown = null;
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o && 'n' in o ? `${k}:${o.n}` : k), i18n: { language: 'en' } }) }));
vi.mock('@/api/registers', () => ({
  useCopyToSites: () => ({ mutate: (v: unknown, h: { onSuccess: (r: unknown) => void }) => { mutate(v); if (result) h.onSuccess(result); }, isPending: false }),
  useCopyToSitesLimit: () => ({ data: { max_sites: 2 } }),
}));
vi.mock('./Toast', () => ({ useToast: () => () => undefined }));
vi.mock('./RegisterFieldTypes', () => ({
  MultiSiteInput: ({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) => <button data-testid="add-site" onClick={() => onChange([...value, `s${value.length + 1}`])}>add</button>,
}));

const def = { register_key: 'procurement', site_scoped: true, fields: [
  { code: 'pr_no', label_en: 'PR No.', label_ar: 'رقم الطلب', type: 'text', warn_duplicates: true },
  { code: 'pr_date', label_en: 'PR date', label_ar: 'تاريخ الطلب', type: 'date' },
  { code: 'total', label_en: 'Total', label_ar: 'الإجمالي', type: 'number', read_only: true },
  { code: 'file1', label_en: 'File', label_ar: 'ملف', type: 'file' },
] } as unknown as RegisterDefinition;
const record = { id: 'rec1', site_code: 'S1' } as unknown as RegisterRecord;
const view = () => render(<MemoryRouter><CopyToSitesDialog def={def} record={record} open onClose={() => undefined} /></MemoryRouter>);

describe('CopyToSitesDialog', () => {
  beforeEach(() => { mutate.mockClear(); result = null; });

  it('lists only copyable fields, starts the duplicate-warned number unticked, and needs sites and a reason', () => {
    view();
    expect(screen.getByTestId('copy-sites-field-pr_date')).toHaveProperty('checked', true);
    expect(screen.getByTestId('copy-sites-field-pr_no')).toHaveProperty('checked', false);
    expect(screen.queryByTestId('copy-sites-field-total')).toBeNull();
    expect(screen.queryByTestId('copy-sites-field-file1')).toBeNull();
    const send = screen.getByTestId('copy-sites-submit') as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.click(screen.getByTestId('add-site'));
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByTestId('copy-sites-reason'), { target: { value: 'Same order' } });
    expect(send.disabled).toBe(false);
  });

  it('blocks a request over the Settings limit', () => {
    view();
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByTestId('add-site'));
    fireEvent.change(screen.getByTestId('copy-sites-reason'), { target: { value: 'Same order' } });
    expect((screen.getByTestId('copy-sites-submit') as HTMLButtonElement).disabled).toBe(true);
  });

  it('sends no field list while the default is untouched, and the narrowed list once changed', () => {
    view();
    fireEvent.click(screen.getByTestId('add-site'));
    fireEvent.change(screen.getByTestId('copy-sites-reason'), { target: { value: 'Same order' } });
    fireEvent.click(screen.getByTestId('copy-sites-submit'));
    expect(mutate).toHaveBeenLastCalledWith({ id: 'rec1', body: { site_ids: ['s1'], reason: 'Same order' } });
    fireEvent.click(screen.getByTestId('copy-sites-field-pr_no'));
    fireEvent.click(screen.getByTestId('copy-sites-submit'));
    expect(mutate).toHaveBeenLastCalledWith({ id: 'rec1', body: { site_ids: ['s1'], reason: 'Same order', fields: ['pr_no', 'pr_date'] } });
  });

  it('shows the copied sites with a link and the skipped sites with the reason', () => {
    result = { copied: 1, skipped: 1, items: [
      { site_id: 'a', site_code: 'AAA', status: 'copied', record_id: 'new1' },
      { site_id: 'b', site_code: 'BBB', status: 'skipped', reason: 'not_found' },
    ] };
    view();
    fireEvent.click(screen.getByTestId('add-site'));
    fireEvent.change(screen.getByTestId('copy-sites-reason'), { target: { value: 'Same order' } });
    fireEvent.click(screen.getByTestId('copy-sites-submit'));
    expect(screen.getByTestId('copy-sites-item-AAA').querySelector('a')?.getAttribute('href')).toBe('/registers/procurement/records/new1');
    expect(screen.getByTestId('copy-sites-item-BBB').textContent).toContain('copySites.skipped');
    expect(screen.getByTestId('copy-sites-item-BBB').textContent).toContain('copySites.reason.not_found');
  });

  it('has the same EN and AR keys for the dialog and the two menu labels', () => {
    const keys = (o: Record<string, unknown>, p = ''): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${p}${k}.`) : [`${p}${k}`]));
    const e = en as unknown as Record<string, Record<string, unknown>>;
    const a = ar as unknown as Record<string, Record<string, unknown>>;
    expect(keys(a.copySites!).sort()).toEqual(keys(e.copySites!).sort());
    for (const k of ['copy_sites', 'copy_sites_hint']) expect(typeof (a.registers as Record<string, unknown>)[k]).toBe('string');
    expect(typeof a.rowActions!.copy_sites).toBe('string');
    expect(typeof e.rowActions!.copy_sites).toBe('string');
    expect(String(a.copySites!.title)).toMatch(/[\u0600-\u06FF]/);
  });
});
