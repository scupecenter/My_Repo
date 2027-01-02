import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { renderApp } from '@/test/utils';
import { Day0Wizard, SectorBlueprints } from './Day0Blueprints';

const mutation = { mutate: vi.fn(), isPending: false, isError: false, error: null };
vi.mock('@/api/day0Blueprints', () => ({
  useDay0: () => ({
    data: {
      settings: {
        enabled: true, show_banner: true, require_positions: true, require_connectors: false,
        require_initial_data: false, allow_skip_optional: true, require_reason: true,
        version: 1, can_edit: true, updated_at: null, updated_by: null,
      },
      completed_at: null,
      steps: [
        { step: 'branding', status: 'pending', choice: null, detail: null, updated_at: null, required: true, link: '/admin/settings/client-setup/branding', verify: { state: 'not_verified', detail: 'Not set yet.' } },
        { step: 'positions', status: 'done', choice: null, detail: null, updated_at: null, required: true, link: '/admin/settings/access', verify: { state: 'verified', detail: '34 active positions.' } },
        { step: 'connectors', status: 'pending', choice: null, detail: null, updated_at: null, required: false, link: '/admin/settings/security/integrations', verify: { state: 'not_verified', detail: '0 enabled connections.' } },
        { step: 'activation', status: 'pending', choice: null, detail: null, updated_at: null, required: true, link: '/admin/settings/client-setup/day0', verify: { state: 'not_verified', detail: 'Not complete yet.' } },
      ],
    },
  }),
  useRecordDay0Step: () => mutation,
  useCompleteDay0: () => mutation,
  useSetDay0Settings: () => mutation,
  useBlueprints: () => ({
    data: {
      settings: {
        enabled: true, require_preview: true, allow_register_rules: true, max_instances: 50,
        default_enabled_on_apply: false, allow_delete: true,
        version: 1, can_edit: true, updated_at: null, updated_by: null,
      },
      blueprints: [{
        id: 'telecom-site-delivery', sector: 'telecom', sector_en: 'Telecom', sector_ar: 'الاتصالات',
        version: 1, name_en: 'Telecom site delivery', name_ar: 'تسليم مواقع الاتصالات',
        description_en: 'Idle records escalate.', description_ar: 'تصعيد السجلات الخاملة.',
        needs_register: true,
        rules: [{ suffix: 'idle-escalation', kind: 'escalation', name_en: 'Idle escalation', name_ar: 'تصعيد الخامل', trigger: 'register_idle', action: 'escalate' }],
      }],
      registers: [{ register_key: 'issues', name_en: 'Issues', name_ar: 'المشكلات' }],
      instances: [],
    },
  }),
  useSetBlueprintSettings: () => mutation,
  useApplyBlueprint: () => mutation,
  useBlueprintInstanceAction: () => mutation,
  previewBlueprint: vi.fn(),
}));

/** Day-0 wizard + sector blueprints (0.15.99980): labels in both languages, steps with live verification, telecom first. */
describe('Day-0 wizard and sector blueprints', () => {
  it('labels every key in English and Arabic', () => {
    expect(Object.keys(en.day0).sort()).toEqual(Object.keys(ar.day0).sort());
    expect(Object.keys(en.blueprints).sort()).toEqual(Object.keys(ar.blueprints).sort());
    expect(en.settings['section_client-setup_day0']).toBeTruthy();
    expect(ar.settings['section_client-setup_day0']).toBeTruthy();
    expect(en.settings['section_alerts_sector-blueprints']).toBeTruthy();
    expect(ar.settings['section_alerts_sector-blueprints']).toBeTruthy();
  });

  it('shows the wizard steps, progress and live verification', async () => {
    renderApp(<Day0Wizard />);
    expect(await screen.findByTestId('page-day0')).toBeTruthy();
    expect(screen.getByTestId('day0-step-positions')).toHaveTextContent('34 active positions.');
    expect(screen.getByTestId('day0-open-connectors')).toBeTruthy();
    expect(screen.getByTestId('day0-complete')).toBeTruthy();
  });

  it('shows telecom blueprints first with their rule kinds', async () => {
    renderApp(<SectorBlueprints />);
    expect(await screen.findByTestId('bp-telecom-site-delivery')).toHaveTextContent('Telecom');
    expect(screen.getByTestId('bp-use-telecom-site-delivery')).toBeTruthy();
    expect(screen.getByTestId('bp-no-instances')).toBeTruthy();
  });
});
