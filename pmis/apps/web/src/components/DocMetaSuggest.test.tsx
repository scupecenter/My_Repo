import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/i18n';

const get = vi.fn();
vi.mock('@/api/client', () => ({ api: { get: (...a: unknown[]) => get(...a) } }));
import { DocMetaSuggest } from './DocMetaSuggest';

const wrap = (ui: React.ReactElement) => render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
beforeEach(() => { get.mockReset(); });

describe('DocMetaSuggest (REG-PROP-7)', () => {
  it('offers the number and date candidates with the register columns, and stores nothing', async () => {
    await i18n.changeLanguage('en');
    get.mockResolvedValue({ file_id: 'f1', text_status: 'ocr',
      suggestion: { number: [{ value: 'PO-1234/05', score: 0.95, source: 'labelled' }], date: [{ value: '2024-03-15', score: 0.9, source: 'labelled' }] },
      fields: { number_fields: [{ code: 'doc_no', label_en: 'Doc No', label_ar: null }], date_fields: [{ code: 'doc_date', label_en: 'Doc date', label_ar: null }] } });
    wrap(<DocMetaSuggest fileId="f1" />);
    expect(get).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId('docmeta-btn-f1'));
    expect(get).toHaveBeenCalledWith('/files/f1/ocr-suggestion');
    expect(await screen.findByTestId('docmeta-number-PO-1234/05')).toBeInTheDocument();
    expect(screen.getByTestId('docmeta-date-2024-03-15')).toBeInTheDocument();
    expect(screen.getByTestId('docmeta-result')).toHaveTextContent(/Number \(Doc No\)/);
    expect(screen.getByTestId('docmeta-result')).toHaveTextContent(/Date \(Doc date\)/);
  });
  it('says so when the file has no readable text yet, and when the request fails', async () => {
    await i18n.changeLanguage('en');
    get.mockResolvedValueOnce({ file_id: 'f2', text_status: null, suggestion: null, fields: null });
    wrap(<DocMetaSuggest fileId="f2" />);
    await userEvent.click(screen.getByTestId('docmeta-btn-f2'));
    expect(await screen.findByTestId('docmeta-none')).toBeInTheDocument();
    get.mockRejectedValueOnce(new Error('x'));
    await userEvent.click(screen.getByTestId('docmeta-btn-f2'));
    expect(await screen.findByTestId('docmeta-error')).toBeInTheDocument();
  });
});
