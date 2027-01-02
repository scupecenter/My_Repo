import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MOBILE_ROLE_INTERFACES,
  resolveConnectMobileSettings,
  type ConnectMobileSettings,
} from '@/api/connectMobile';
import {
  filterNavForMobile,
  isHeavyNativeRoute,
  mobileRoleCandidates,
  resolveMobileInterface,
  type MobileInterfaceSettings,
  type MobileRolePerson,
} from './mobileRole';

/** Role matrix and isolation for the four companion interfaces (decision 557). */

const settings = (patch: Record<string, unknown> = {}): MobileInterfaceSettings => {
  const full: ConnectMobileSettings = resolveConnectMobileSettings({ enabled: true, ...patch });
  return {
    enabled: full.enabled,
    killSwitch: full.killSwitch,
    interfaces: full.interfaces,
    employee: full.employee,
    connect: full.connect,
  };
};
const allOn = () =>
  settings({
    interfaces: {
      field: { enabled: true },
      contractor: { enabled: true },
      reviewer: { enabled: true },
      executive: { enabled: true },
    },
  });

const person = (over: Partial<MobileRolePerson>): MobileRolePerson => ({
  assignments: [],
  effective: { nav: [], grants: [] },
  ...over,
});
const fieldPerson = person({
  assignments: [{ role: { code: 'FIELD_TECHNICIAN' }, permission_level: 'entry' }],
  effective: { nav: ['my_work', 'sites', 'inbox'], grants: [] },
});
const guestPerson = person({
  assignments: [{ role: { code: 'GUEST' }, permission_level: 'view' }],
  effective: { nav: ['sites', 'dashboard', 'approvals'], grants: [] },
});
const reviewerPerson = person({
  assignments: [{ role: { code: 'QC_REVIEWER' }, permission_level: 'review' }],
  effective: { nav: ['approvals', 'inbox', 'my_work'], grants: [] },
});
const executivePerson = person({
  assignments: [{ role: { code: 'STEERING_MEMBER' }, permission_level: 'approve' }],
  effective: {
    nav: ['dashboard', 'approvals', 'inbox'],
    grants: [{ module_key: 'dashboard', action: 'view' }],
  },
});

describe('mobile role matrix', () => {
  it('defaults every role interface to the shared contract defaults, off until enabled', () => {
    const full = resolveConnectMobileSettings({});
    expect(full.interfaces).toEqual(DEFAULT_MOBILE_ROLE_INTERFACES);
    for (const role of Object.values(DEFAULT_MOBILE_ROLE_INTERFACES)) {
      expect(role.enabled).toBe(false);
    }
  });

  it('resolves each role to its own interface, tabs and start route', () => {
    const s = allOn();
    expect(resolveMobileInterface({ person: fieldPerson, settings: s, surface: true })).toMatchObject({
      role: 'field', startRoute: '/field', tabs: ['field', 'my_work', 'sites', 'inbox'],
    });
    expect(resolveMobileInterface({ person: guestPerson, settings: s, surface: true })).toMatchObject({
      role: 'contractor', startRoute: '/portal', tabs: ['portal'],
    });
    expect(resolveMobileInterface({ person: reviewerPerson, settings: s, surface: true })).toMatchObject({
      role: 'reviewer', startRoute: '/approvals', tabs: ['approvals', 'inbox', 'my_work'],
    });
    expect(resolveMobileInterface({ person: executivePerson, settings: s, surface: true })).toMatchObject({
      role: 'executive', startRoute: '/dashboard',
      tabs: ['dashboard', 'steering_committee', 'approvals', 'inbox'],
    });
  });


  it('routes every exact decision 557 role code to its one interface (items 105, 114)', () => {
    const cases: Array<[string, string, string[]]> = [
      ['SITE_ENG', 'field', ['my_work', 'sites', 'inbox']],
      ['SITE_ENG_CW', 'field', ['my_work', 'sites', 'inbox']],
      ['SITE_ENG_TE', 'field', ['my_work', 'sites', 'inbox']],
      ['FIELD_TEAM_LEADER', 'field', ['my_work', 'sites', 'inbox']],
      ['CONTRACTOR_TEAM_LEADER', 'contractor', ['sites', 'inbox', 'approvals', 'dashboard']],
      ['CW_TL', 'reviewer', ['approvals', 'inbox']],
      ['TE_TL', 'reviewer', ['approvals', 'inbox']],
      ['QC_GENERAL', 'reviewer', ['approvals', 'inbox']],
      ['QA_ASSURANCE', 'reviewer', ['approvals', 'inbox']],
      ['PM', 'executive', ['dashboard', 'approvals', 'inbox']],
      ['PMO_MANAGER', 'executive', ['dashboard', 'approvals', 'inbox']],
      ['SPONSOR', 'executive', ['dashboard', 'approvals', 'inbox']],
      ['STEERING', 'executive', ['dashboard', 'approvals', 'inbox']],
      ['STEERING_MEMBER', 'executive', ['dashboard', 'approvals', 'inbox']],
      ['STEERING_CHAIR', 'executive', ['dashboard', 'approvals', 'inbox']],
    ];
    for (const [code, role, nav] of cases) {
      const p = person({
        assignments: [{ role: { code }, permission_level: 'entry' }],
        effective: { nav, grants: [] },
      });
      expect(mobileRoleCandidates(p), code).toEqual([role]);
      expect(
        resolveMobileInterface({ person: p, settings: allOn(), surface: true })?.role,
        code,
      ).toBe(role);
    }
  });

  it('an exact narrower role is never widened by a second exact role', () => {
    const both = person({
      assignments: [
        { role: { code: 'PM' }, permission_level: 'approve' },
        { role: { code: 'CONTRACTOR_TEAM_LEADER' }, permission_level: 'entry' },
      ],
      effective: { nav: ['dashboard', 'approvals', 'sites', 'inbox'], grants: [] },
    });
    expect(mobileRoleCandidates(both)).toEqual(['contractor', 'executive']);
    expect(resolveMobileInterface({ person: both, settings: allOn(), surface: true })?.role)
      .toBe('contractor');
    const fieldExec = person({
      assignments: [
        { role: { code: 'PMO_MANAGER' }, permission_level: 'approve' },
        { role: { code: 'SITE_ENG' }, permission_level: 'entry' },
      ],
      effective: { nav: ['dashboard', 'approvals', 'my_work', 'sites', 'inbox'], grants: [] },
    });
    expect(mobileRoleCandidates(fieldExec)).toEqual(['field', 'executive']);
  });

  it('the server decision binds the shell: no wider interface, null means none', () => {
    // Every interface enabled in settings, yet a field employee the
    // server decided to field_internal never resolves executive, and a
    // server null (no mobile role) resolves nothing at all.
    expect(
      resolveMobileInterface({
        person: fieldPerson, settings: allOn(), surface: true,
        serverInterface: 'field_internal',
      })?.role,
    ).toBe('field');
    expect(
      resolveMobileInterface({
        person: executivePerson, settings: allOn(), surface: true,
        serverInterface: 'field_internal',
      })?.role,
    ).toBe('field');
    expect(
      resolveMobileInterface({
        person: executivePerson, settings: allOn(), surface: true,
        serverInterface: null,
      }),
    ).toBeNull();
    expect(
      resolveMobileInterface({
        person: executivePerson, settings: allOn(), surface: true,
        serverInterface: 'not_a_role',
      }),
    ).toBeNull();
    expect(
      resolveMobileInterface({
        person: executivePerson, settings: allOn(), surface: true,
        serverInterface: 'executive',
      })?.role,
    ).toBe('executive');
  });

  it('interfaces are off until enabled, and the desktop surface never resolves one', () => {
    expect(resolveMobileInterface({ person: fieldPerson, settings: settings(), surface: true })).toBeNull();
    expect(resolveMobileInterface({ person: fieldPerson, settings: allOn(), surface: false })).toBeNull();
    const killed = settings({ killSwitch: true, interfaces: { field: { enabled: true } } });
    expect(resolveMobileInterface({ person: fieldPerson, settings: killed, surface: true })).toBeNull();
  });

  it('falls through to the next enabled candidate, never forcing a role into another interface', () => {
    const onlyField = settings({ interfaces: { field: { enabled: true } } });
    // The executive also holds my_work-adjacent permissions via approvals, but
    // has no field candidate, so no interface resolves instead of a wrong one.
    expect(mobileRoleCandidates(executivePerson)).toEqual(['executive', 'reviewer']);
    expect(resolveMobileInterface({ person: executivePerson, settings: onlyField, surface: true })).toBeNull();
    const reviewerOn = settings({ interfaces: { reviewer: { enabled: true } } });
    expect(resolveMobileInterface({ person: executivePerson, settings: reviewerOn, surface: true })?.role)
      .toBe('reviewer');
  });

  it('isolation: a guest only ever gets the contractor interface and portal tab', () => {
    expect(mobileRoleCandidates(guestPerson)).toEqual(['contractor']);
    const r = resolveMobileInterface({ person: guestPerson, settings: allOn(), surface: true });
    expect(r?.tabs).toEqual(['portal']);
    const contractorStaff = person({
      assignments: [{ role: { code: 'CONTRACTOR' }, permission_level: 'entry' }],
      effective: { nav: ['sites', 'inbox', 'approvals', 'my_work'], grants: [] },
    });
    expect(mobileRoleCandidates(contractorStaff)).toEqual(['contractor']);
    expect(resolveMobileInterface({ person: contractorStaff, settings: allOn(), surface: true })?.tabs)
      .toEqual(['portal', 'sites', 'inbox']);
  });

  it('tab order and start route are confined to the role, and switches remove tabs', () => {
    const s = settings({
      interfaces: {
        field: { enabled: true, tabOrder: ['inbox', 'approvals', 'field', 'field'], startRoute: '/approvals' },
      },
      employee: { notificationsInboxEnabled: false },
    });
    const r = resolveMobileInterface({ person: fieldPerson, settings: s, surface: true });
    expect(r?.tabs).toEqual(['field']);
    expect(r?.startRoute).toBe('/field');
  });

  it('negative: the Executive Pulse can never widen a lower role interface', () => {
    const s = settings({
      interfaces: {
        field: { enabled: true, executivePulse: true },
        contractor: { enabled: true, executivePulse: true },
        reviewer: { enabled: true, executivePulse: true },
        executive: { enabled: true, executivePulse: true },
      },
    });
    expect(s.interfaces.field.executivePulse).toBe(false);
    expect(s.interfaces.contractor.executivePulse).toBe(false);
    expect(s.interfaces.reviewer.executivePulse).toBe(false);
    expect(s.interfaces.executive.executivePulse).toBe(true);
    expect(resolveMobileInterface({ person: fieldPerson, settings: s, surface: true })?.config.executivePulse)
      .toBe(false);
  });

  it('reviewer and executive can never be given an offline queue', () => {
    const s = settings({
      interfaces: { reviewer: { enabled: true, offlineEnabled: true }, executive: { enabled: true, offlineEnabled: true } },
    });
    expect(s.interfaces.reviewer.offlineEnabled).toBe(false);
    expect(s.interfaces.executive.offlineEnabled).toBe(false);
    expect(resolveMobileInterface({ person: reviewerPerson, settings: s, surface: true })?.config.offlineEnabled)
      .toBe(false);
  });
});

describe('heavy native routes and nav enforcement', () => {
  it('blocks settings engine, roles, WBS, Gantt, P6, BOQ and tenders on native only', () => {
    for (const p of [
      '/admin/settings/connect/mobile', '/settings/engines-hub', '/admin/roles', '/admin/users',
      '/pmo-wbs', '/projects/1/wbs', '/plan/gantt', '/p6/import', '/registers/contract_boq',
      '/registers/tenders',
    ]) expect(isHeavyNativeRoute(p), p).toBe(true);
    for (const p of ['/field', '/approvals', '/dashboard', '/sites', '/my-work', '/portal', '/inbox']) {
      expect(isHeavyNativeRoute(p), p).toBe(false);
    }
  });

  it('enforces employee/connect switches and heavy routes in the native menu only', () => {
    const items = [
      { key: 'my_work', to: '/my-work' },
      { key: 'approvals', to: '/approvals' },
      { key: 'messages', to: '/messages' },
      { key: 'admin.settings', to: '/admin/settings' },
      { key: 'contract_boq', to: '/registers/contract_boq' },
    ];
    const s = settings({ employee: { approvalsEnabled: false }, connect: { chatEnabled: false } });
    expect(filterNavForMobile(items, s, true).map((i) => i.key)).toEqual(['my_work']);
    expect(filterNavForMobile(items, s, false)).toHaveLength(items.length);
  });
});
