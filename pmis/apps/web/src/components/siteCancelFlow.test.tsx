import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { useCancelImpact, canChangeSiteCode } from '@/api/siteCancel';
import { db, mockExtraGrants } from '@/mocks/db';
import { detail, siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { ChangeSiteCodeDialog } from './ChangeSiteCodeDialog';
import { SiteCancelImpact } from './SiteCancelImpact';

const Impact = ({ id }: { id: string }) => { const q = useCancelImpact(id, true); return <SiteCancelImpact impact={q.data} siteCode={q.data?.site_code} />; };

describe('SC-1 flow (mock API)', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`${locale}: the cancel-impact endpoint feeds the warning`, async () => {
      await signIn('pm');
      renderApp(<Impact id={siteIdOf(2)} />, { locale });
      expect(await screen.findByTestId('cancel-impact-tasks')).toHaveTextContent('4');
      expect(screen.getByTestId('cancel-impact-reg-procurement')).toHaveTextContent(locale === 'ar' ? 'المشتريات' : 'Procurement');
    });
    it(`${locale}: change Site ID needs a reason, refuses a code an active site holds, then saves`, async () => {
      mockExtraGrants.length = 0; mockExtraGrants.push({ module_key: 'sites.edit_site_code', action: 'administer', region_ids: 'all' });   // the right is seeded off; the mock honours it
      await signIn('pm');
      db().session!.stepupAt = Date.now();
      const u = userEvent.setup();
      let done = '';
      renderApp(<ChangeSiteCodeDialog siteId={siteIdOf(2)} siteCode="OLD-1" version={1} onClose={() => undefined} onDone={(c) => { done = c; }} />, { locale });
      const input = await screen.findByTestId('change-code-input');
      await u.type(input, 'ZZ-NEW-77');
      const reason = () => screen.getAllByRole('textbox').find((x) => x !== input)!;
      await u.type(reason(), 'typo fix');
      await u.clear(input); await u.type(input, detail(3).site_code);
      await u.click(screen.getByRole('button', { name: /Save|حفظ/ }));
      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(done).toBe('');
      await u.clear(input); await u.type(input, 'ZZ-NEW-77');
      await u.click(screen.getByRole('button', { name: /Save|حفظ/ }));
      await waitFor(() => expect(done).toBe('ZZ-NEW-77'));
    });
  }
  it('the Change Site ID path needs a System Admin with sites.edit_site_code / administer', () => {
    const g = (module_key: string, action: string) => ({ module_key, action });
    expect(canChangeSiteCode({ is_system_admin: true, effective: { grants: [g('sites.edit_site_code', 'administer')] } })).toBe(true);
    expect(canChangeSiteCode({ is_system_admin: true, effective: { grants: [] } })).toBe(false);
    expect(canChangeSiteCode({ is_system_admin: false, effective: { grants: [g('sites.edit_site_code', 'administer')] } })).toBe(false);
    expect(canChangeSiteCode(undefined)).toBe(false);
  });
});
