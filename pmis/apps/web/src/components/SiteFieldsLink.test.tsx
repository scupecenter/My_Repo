import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SiteFields } from './SiteFields';

/** LNK-20 (contract 0.15.4580): a link custom field shows the target's label as a link; a target the caller cannot read shows the bare id. */
const site = (links: Record<string, { label: string; href: string }>) => ({
  id: 's1', version: 1, custom: { parent_site: '11111111-1111-4111-8111-111111111111', gone: '22222222-2222-4222-8222-222222222222' },
  custom_links: links,
  custom_fields: [
    { code: 'parent_site', label_en: 'Parent site', label_ar: 'الموقع الأب', type: 'link', can_edit: false },
    { code: 'gone', label_en: 'Old link', label_ar: null, type: 'link', can_edit: false },
  ],
}) as never;

describe('SiteFields link type', () => {
  it('renders a link with the label and the bare id when the target is not readable', async () => {
    await signIn('pm');
    renderApp(<SiteFields site={site({ parent_site: { label: 'TRP-001 · Hill', href: '/sites/11111111-1111-4111-8111-111111111111' } })} />, { route: '/x' });
    const a = await screen.findByTestId('site-field-link-parent_site');
    expect(a).toHaveTextContent('TRP-001 · Hill');
    expect(a).toHaveAttribute('href', '/sites/11111111-1111-4111-8111-111111111111');
    expect(screen.getByTestId('site-field-gone')).toHaveTextContent('22222222-2222-4222-8222-222222222222');
    expect(screen.queryByTestId('site-field-link-gone')).toBeNull();
  });
});
