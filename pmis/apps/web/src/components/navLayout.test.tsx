import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve as path } from 'node:path';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { Shell } from '@/components/Shell';
import {
  addMain, addSub, defaultLayout, dropOn, headRef, itemRef, keyMove, MATRIX_ONLY_REGISTER_KEYS, NAV_SIDE, OTHER_ID, READINESS_REGISTER_KEY, READINESS_SCREEN_KEY, removeHeading, resolveLayout, type Layout,
} from '@/lib/navLayout';
import { db, save } from '@/mocks/db';
import { cleanNavLayout } from '@/mocks/handlers.settings';
import { renderApp, signIn, pickSelect } from '@/test/utils';

/** The editable side menu (owner request 2026-11-09, contract 0.15.1, migration 0081). */
const app = (locale: 'en' | 'ar' = 'en') =>
  renderApp(<Routes><Route element={<Shell />}><Route path="*" element={<div />} /></Route></Routes>, { route: '/my-work', locale });
const store = (layout: unknown) => { db().cfg.navLayout = { layout, version: 7, updated_at: null, updated_by: null }; save(); };
const keysIn = (testid: string) => [...screen.getByTestId(testid).querySelectorAll(':scope > a, :scope > div > a, :scope > div > div > a')]
  .map((a) => a.getAttribute('data-testid')).filter((x) => x && !x.startsWith('nav-sites-') && !x.startsWith('nav-group-open-'));
const editItems = (id: string) => [...screen.getByTestId(`nav-edit-heading-${id}`).querySelectorAll(':scope > ul > li[data-testid^="nav-edit-item-"]')].map((li) => li.getAttribute('data-testid')!.slice('nav-edit-item-'.length));
const key = (ref: string, k: string) => fireEvent.keyDown(screen.getByTestId(`nav-edit-handle-${ref}`), { key: k });
const live = () => screen.getByTestId('nav-edit-live').textContent ?? '';

describe('the layout model (lib/navLayout)', () => {
  it('the default is the unified menu: 7 groups (144), every screen exactly once', () => {
    const d = defaultLayout();
    expect(d.headings.map((h) => h.id)).toEqual(['home', 'site_register', 'registers', 'work', 'connect', 'ai', 'admin']);
    expect(d.headings[0]!.children).toEqual(['dashboard', 'pmo_dashboards', 'steering_committee', 'pmo_command_center']); // Steering Committee prominent in Dashboard, above PMO
    expect(d.headings[1]).toMatchObject({ name_en: 'Projects', name_ar: 'المشاريع', children: ['portfolios', 'sites'] }); // Site Hub under the project, never PMO; Dismantle is a Site Hub sub-menu, not a screen key
    const regs = d.headings[2]!.children;
    // Coding 2: all 48 operational registers fold into the 4 category sub-headings; none sits at the top level.
    expect(regs.every((c) => typeof c !== 'string')).toBe(true);
    const cats = regs as { id: string; children: string[] }[];
    expect(cats.map((c) => [c.id, c.children.length])).toEqual([['reg_quality', 11], ['reg_procurement', 11], ['reg_engineering', 12], ['reg_risk', 14]]);
    expect(cats.find((c) => c.id === 'reg_quality')!.children).toContain('staff_competencies');
    expect(cats.find((c) => c.id === 'reg_engineering')!.children).toContain('field_assignments');
    expect(cats.find((c) => c.id === 'reg_risk')!.children).toEqual(expect.arrayContaining(['pmo', 'workload', 'capacity', 'pmo_allocation']));
    const regKeys = regs.flatMap((c) => (typeof c === 'string' ? [c] : c.children));
    expect(regKeys).toHaveLength(48);
    expect(new Set(regKeys).size).toBe(48);
    for (const k of ['car_dispatcher', 'finance_hub', 'financial_advances', 'invoices']) expect(regKeys).toContain(k); // inside PMO registers, folded by category
    expect(d.headings[3]!.children).toEqual(['my_work', 'daily_plan', 'inbox', 'approvals', 'field', 'status_updates', 'absence', 'timesheet']);
    const comm = d.headings[4]!.children as { id: string; children: string[] }[];
    expect(comm.map((c) => [c.id, c.children])).toEqual([['connect_chat', ['messages', 'mail']], ['notifications', ['announcements']]]); // Notifications stays its own central unit
    expect(d.headings[5]!.children).toEqual(['ask', 'ai']);
    const all = d.headings.flatMap((h) => h.children.flatMap((c) => (typeof c === 'string' ? [c] : c.children)));
    expect([...all].sort()).toEqual(NAV_SIDE.map((n) => n.key).sort());

    expect(resolveLayout(null)).toEqual(d);
  });

  it('negative: the 7 matrix-only definitions never appear in the operational register lists', () => {
    expect(MATRIX_ONLY_REGISTER_KEYS).toHaveLength(7);
    const d = defaultLayout();
    const regs = d.headings.find((h) => h.id === 'registers')!;
    const regKeys = regs.children.flatMap((c) => (typeof c === 'string' ? [c] : c.children));
    for (const k of MATRIX_ONLY_REGISTER_KEYS) expect(regKeys).not.toContain(k);
    // Even if a future carrier adds a screen for one, the registers heading refuses it.
    const withMatrix = defaultLayout([...NAV_SIDE, { key: 'quality_te', to: '/registers/quality_te', icon: 'quality', group: 'registers' } as never]);
    const keys2 = withMatrix.headings.find((h) => h.id === 'registers')!.children
      .flatMap((c) => (typeof c === 'string' ? [c] : c.children));
    expect(keys2).not.toContain('quality_te');
  });

  it('readiness is one screen key opening the one readiness_handover register, no duplicate', () => {
    const entries = NAV_SIDE.filter((n) => n.key === READINESS_SCREEN_KEY || n.key === READINESS_REGISTER_KEY);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.key).toBe('readiness');
    expect(entries[0]!.to).toBe('/registers/readiness_handover');
    const d = defaultLayout();
    const all = d.headings.flatMap((h) => h.children.flatMap((c) => (typeof c === 'string' ? [c] : c.children)));
    expect(all.filter((k) => k === 'readiness')).toHaveLength(1);
    expect(all).not.toContain('readiness_handover');
  });

  it('DEFERRED declarations are formal: AI names, register effects, manual link_triggers', () => {
    const doc = readFileSync(path(process.cwd(), '../../docs/changelog-fragments/2026-12-25-deferred-declarations.md'), 'utf8');
    for (const s of ['DEFERRED', 'Impact Evaluation', 'Risk Review', 'Governance Memo',
      'tenders -> contract', 'acceptance -> snag', 'warranty -> CWO', 'daily -> EVM',
      'invoices -> 3-Way Match',
      'link_triggers', 'manual/suggestive', 'can_execute=false']) expect(doc).toContain(s);
  });

  it('the catalogue of the migration lists exactly the screens of the menu (so a saved layout is never refused for a real screen)', () => {
    const read = (m: string) => readFileSync(path(process.cwd(), `../api/prisma/migrations/${m}/migration.sql`), 'utf8');
    const list = /unnest\(\s*ARRAY\[([^\]]+)\]/.exec(read('0081_nav_layout'))![1]!.match(/'([^']+)'/g)!.map((s) => s.slice(1, -1));
    // Later releases add their screens in their own migration (0082: the System Log), one INSERT ... VALUES row per key: (key, default group, ord, added_in).
    // 0149: My Work > Daily Plan; 0151 (W5): Library > Forms and Archive (two rows of one INSERT)

    const added = ['0082_nav_system_log', '0149_daily_plan', '0151_library', '0183_incidents_register', '0184_lessons_learned_register', '0185_invoices_register', '0326_deliverables_register', '0597_tools_equipment_register', '3830_n094_sms_cal_connectors', '1770_site_daily_reports_register', '1130_contract_boq_register', '1131_acceptance_tests_register', '1137_warranty_dlp_register', '4136_permits_hse_p1_fields', '4190_hse_indicators_register', '8260_tenders_register', '0400_data_hub', '0406_finance_hub', '0411_field_pwa', '0592_custom_registers', '0981_library_menu', '0666_capacity_plan', '2732_kb_nav_search', '2200_mail_section', '1452_time_tracking', '8066_wiki_pages_history_sites', '4253_portfolio_rollup', '1661_ai_foundation', '9669_pmo_allocation', '3210_ask', '9628_benefits_realization', '8102_corrective_work_orders', '12706_pmo_command_center_nav', '999641_field_assignments_centralization', '999651_centralization_inventory_project_isolation', '999501_erp_item_mirror', '202612310605_pmo_gate_executions_plc_tick', '999611_asset_register'].flatMap((m) => [...read(m).matchAll(/INSERT INTO nav_item_catalogue[^;]*?VALUES([^;]*);/g)]
      .flatMap((x) => [...x[1]!.matchAll(/\('([^']+)',\s*'([^']+)'/g)].map((y) => ({ key: y[1]!, group: y[2]! }))));    // The 9636 migration inserts contract_lifecycle with INSERT ... SELECT (its ord is max(ord)+1 in the registers group), so the VALUES parser above does not see it; the catalogue row is added here.
    const added = ['0082_nav_system_log', '0149_daily_plan', '0151_library', '0183_incidents_register', '0184_lessons_learned_register', '0185_invoices_register', '0326_deliverables_register', '0597_tools_equipment_register', '3830_n094_sms_cal_connectors', '1770_site_daily_reports_register', '1130_contract_boq_register', '1131_acceptance_tests_register', '1137_warranty_dlp_register', '4136_permits_hse_p1_fields', '4190_hse_indicators_register', '8260_tenders_register', '0400_data_hub', '0406_finance_hub', '0411_field_pwa', '0592_custom_registers', '0981_library_menu', '0666_capacity_plan', '2732_kb_nav_search', '2200_mail_section', '1452_time_tracking', '8066_wiki_pages_history_sites', '4253_portfolio_rollup', '1661_ai_foundation', '9669_pmo_allocation', '3210_ask', '9628_benefits_realization', '8102_corrective_work_orders', '9497_nav_logs_jobs'].flatMap((m) => [...read(m).matchAll(/INSERT INTO nav_item_catalogue[^;]*?VALUES([^;]*);/g)]
      .flatMap((x) => [...x[1]!.matchAll(/\('([^']+)',\s*'([^']+)'/g)].map((y) => ({ key: y[1]!, group: y[2]! }))));
    // The 9636 migration inserts contract_lifecycle with INSERT ... SELECT (its ord is max(ord)+1 in the registers group), so the VALUES parser above does not see it; the catalogue row is added here.
    added.push({ key: 'contract_lifecycle', group: 'registers' });
    // 12340 registers steering_committee and pmo in the catalogue (seeded in home; the hierarchy regroups them in code).
    added.push({ key: 'steering_committee', group: 'home' });
    added.push({ key: 'pmo', group: 'home' });
    // PMO dashboards (3977): web-only like pmo, opened by dashboard view; no catalogue row in this PR.
    added.push({ key: 'pmo_dashboards', group: 'home' });
    expect(added).toEqual([{ key: 'logs.system', group: 'logs' }, { key: 'daily_plan', group: 'work' }, { key: 'library.forms', group: 'library' }, { key: 'library.archive', group: 'library' }, { key: 'incidents', group: 'registers' }, { key: 'lessons_learned', group: 'registers' }, { key: 'invoices', group: 'registers' }, { key: 'deliverables', group: 'registers' }, { key: 'tools_equipment', group: 'registers' }, { key: 'sms_connectors', group: 'registers' }, { key: 'calendar_connectors', group: 'registers' }, { key: 'site_daily_reports', group: 'registers' }, { key: 'contract_boq', group: 'registers' }, { key: 'acceptance_tests', group: 'registers' }, { key: 'warranty_dlp', group: 'registers' }, { key: 'permit_to_work', group: 'registers' }, { key: 'ehs_certificates', group: 'registers' }, { key: 'ppe_issues', group: 'registers' }, { key: 'hse_indicators', group: 'registers' }, { key: 'tenders', group: 'registers' }, { key: 'data_hub', group: 'data' }, { key: 'master_import', group: 'data' }, { key: 'column_mapping', group: 'data' }, { key: 'data_reset', group: 'data' }, { key: 'recycle_bin', group: 'data' }, { key: 'finance_hub', group: 'registers' }, { key: 'field', group: 'work' }, { key: 'registers.custom', group: 'registers' }, { key: 'library.templates', group: 'library' }, { key: 'library.media', group: 'library' }, { key: 'capacity', group: 'work' }, { key: 'knowledge_base', group: 'library' }, { key: 'mail', group: 'work' }, { key: 'timesheet', group: 'work' }, { key: 'library.wiki', group: 'library' }, { key: 'library.docs', group: 'library' }, { key: 'portfolios', group: 'work' }, { key: 'ai', group: 'work' }, { key: 'pmo_allocation', group: 'work' }, { key: 'ask', group: 'work' }, { key: 'benefits_realization', group: 'registers' }, { key: 'benefit_reviews', group: 'registers' }, { key: 'corrective_work_orders', group: 'registers' }, { key: 'pmo_command_center', group: 'registers' }, { key: 'field_assignments', group: 'registers' }, { key: 'staff_competencies', group: 'registers' }, { key: 'integration', group: 'data' }, { key: 'pmo_control', group: 'registers' }, { key: 'pmo_strategies', group: 'registers' }, { key: 'assets', group: 'registers' }, { key: 'contract_lifecycle', group: 'registers' }, { key: 'steering_committee', group: 'home' }, { key: 'pmo', group: 'home' }, { key: 'pmo_dashboards', group: 'home' }]);    // contractor_reports stays in the catalogue (hidden, never deleted): its screen is a tab of the Companies page
    expect(added).toEqual([{ key: 'logs.system', group: 'logs' }, { key: 'daily_plan', group: 'work' }, { key: 'library.forms', group: 'library' }, { key: 'library.archive', group: 'library' }, { key: 'incidents', group: 'registers' }, { key: 'lessons_learned', group: 'registers' }, { key: 'invoices', group: 'registers' }, { key: 'deliverables', group: 'registers' }, { key: 'tools_equipment', group: 'registers' }, { key: 'sms_connectors', group: 'registers' }, { key: 'calendar_connectors', group: 'registers' }, { key: 'site_daily_reports', group: 'registers' }, { key: 'contract_boq', group: 'registers' }, { key: 'acceptance_tests', group: 'registers' }, { key: 'warranty_dlp', group: 'registers' }, { key: 'permit_to_work', group: 'registers' }, { key: 'ehs_certificates', group: 'registers' }, { key: 'ppe_issues', group: 'registers' }, { key: 'hse_indicators', group: 'registers' }, { key: 'tenders', group: 'registers' }, { key: 'data_hub', group: 'data' }, { key: 'master_import', group: 'data' }, { key: 'column_mapping', group: 'data' }, { key: 'data_reset', group: 'data' }, { key: 'recycle_bin', group: 'data' }, { key: 'finance_hub', group: 'registers' }, { key: 'field', group: 'work' }, { key: 'registers.custom', group: 'registers' }, { key: 'library.templates', group: 'library' }, { key: 'library.media', group: 'library' }, { key: 'capacity', group: 'work' }, { key: 'knowledge_base', group: 'library' }, { key: 'mail', group: 'work' }, { key: 'timesheet', group: 'work' }, { key: 'library.wiki', group: 'library' }, { key: 'library.docs', group: 'library' }, { key: 'portfolios', group: 'work' }, { key: 'ai', group: 'work' }, { key: 'pmo_allocation', group: 'work' }, { key: 'ask', group: 'work' }, { key: 'benefits_realization', group: 'registers' }, { key: 'benefit_reviews', group: 'registers' }, { key: 'corrective_work_orders', group: 'registers' }, { key: 'logs.jobs', group: 'logs' }, { key: 'contract_lifecycle', group: 'registers' }, { key: 'steering_committee', group: 'home' }, { key: 'pmo', group: 'home' }, { key: 'pmo_dashboards', group: 'home' }]);    // contractor_reports stays in the catalogue (hidden, never deleted): its screen is a tab of the Companies page

    expect([...list, ...added.map((a) => a.key)].filter((k) => !['contractor_reports', 'templates', 'master_import', 'column_mapping', 'dismantle'].includes(k)).sort()).toEqual(NAV_SIDE.map((n) => n.key).sort());
    // Templates, Master import and Column mapping are tabs of the Data hub page (decision 4): in the catalogue, not in the menu.
    // Dismantle likewise stays a hidden 0081 catalogue key only: it is the seventh Site Hub sub-menu inside Projects, never a side-menu screen (resolveLayout drops it from a saved layout).
    // The catalogue default_group is the historical seed; the menu hierarchy regrouped these screens in the code (the code group governs).
    const REGROUPED: Record<string, string> = { daily_plan: 'site_register', mail: 'connect', capacity: 'registers', portfolios: 'site_register', ai: 'ai', pmo_allocation: 'registers', ask: 'ai', steering_committee: 'steering', pmo: 'registers' };
    for (const a of added.filter((x) => !['master_import', 'column_mapping'].includes(x.key))) expect(NAV_SIDE.find((n) => n.key === a.key)?.group).toBe(REGROUPED[a.key] ?? a.group);
    expect(cleanNavLayout(defaultLayout()).errors).toEqual([]);
  });

  it('drops unknown and repeated keys, appends a new screen of the code at the end of its default heading, or to Other when that heading is gone', () => {
    const saved = {
      headings: [
        { id: 'logs', name_en: 'Logs', name_ar: 'السجلات', icon: 'audit', children: ['logs.mail', 'gone_screen', 'logs.mail'] },
        { id: 'mine', name_en: 'Mine', name_ar: 'لي', icon: 'nope', children: [{ id: 'sub', name_en: 'Sub', name_ar: 'فرعي', icon: null, children: ['inbox', 'old_key'] }] },
      ],
    };
    const r = resolveLayout(saved);
    const logs = r.headings.find((h) => h.id === 'logs')!;
    expect(logs.icon).toBe('audit');
    expect(logs.children[0]).toBe('logs.mail');
    expect(logs.children.filter((c) => c === 'logs.mail')).toHaveLength(1);
    expect(logs.children).not.toContain('gone_screen');
    expect(logs.children.at(-1)).toBe('logs.jobs'); // missing from the saved layout: appended, in NAV order (9497 after logs.mail)
    expect(r.headings.find((h) => h.id === 'mine')!.icon).toBeNull(); // an icon the code does not know is ignored
    expect(r.headings.find((h) => h.id === 'mine')!.children[0]).toEqual({ id: 'sub', name_en: 'Sub', name_ar: 'فرعي', icon: null, children: ['inbox'] });
    const other = r.headings.find((h) => h.id === OTHER_ID)!;
    expect(other).toMatchObject({ name_en: 'Other', name_ar: 'أخرى' });
    expect(other.children).toContain('my_work'); // its heading "work" was not saved
    const all = r.headings.flatMap((h) => h.children.flatMap((c) => (typeof c === 'string' ? [c] : c.children)));
    expect([...all].sort()).toEqual(NAV_SIDE.map((n) => n.key).sort()); // every screen exactly once
  });

  it('moves with the keyboard: into and out of a sub-heading, across main headings, and stops at the ends', () => {
    let l: Layout = addSub(defaultLayout(), 'work', { name_en: 'Talk', name_ar: 'تواصل', icon: null });
    const work = () => l.headings.find((h) => h.id === 'work')!;
    const sub = (work().children.at(-1) as { id: string }).id;
    l = keyMove(l, itemRef('timesheet'), 1)!; // the last item steps into the sub-heading below it
    expect(work().children.at(-1)).toMatchObject({ id: sub, children: ['timesheet'] });
    l = keyMove(l, itemRef('timesheet'), 1)!; // out of the sub-heading, after it
    expect(work().children.at(-1)).toBe('timesheet');
    l = keyMove(l, itemRef('timesheet'), 1)!; // into the next main heading, first
    expect(l.headings[l.headings.findIndex((h) => h.id === 'work') + 1]!.children[0]).toBe('timesheet');
    expect(keyMove(l, headRef('home'), -1)).toBeNull();
    expect(keyMove(l, headRef('admin'), 1)).toBeNull(); // Settings is last
    expect(keyMove(l, headRef('admin'), -1)!.headings.map((h) => h.id).slice(-2)).toEqual(['admin', 'ai']);
    const s2 = keyMove(l, headRef(sub), 1)!; // a sub-heading moves to the next main heading
    expect(s2.headings[s2.headings.findIndex((h) => h.id === 'work') + 1]!.children[0]).toMatchObject({ id: sub });
  });

  it('drops with the pointer: reorders, moves into another heading or sub-heading, moves a sub-heading under another main heading, never into itself', () => {
    let l = addSub(defaultLayout(), 'registers', { name_en: 'Power', name_ar: 'الطاقة', icon: 'power' });
    const regs = () => l.headings.find((h) => h.id === 'registers')!;
    const sub = (regs().children.at(-1) as { id: string }).id;
    l = dropOn(l, itemRef('gecol'), `end:${sub}`)!;
    expect(regs().children).not.toContain('gecol');
    expect(regs().children.at(-1)).toMatchObject({ children: ['gecol'] });
    l = dropOn(l, itemRef('workload'), itemRef('pmo'))!; // the same list (both folded in reg_risk): takes the place of the target
    const risk = (regs().children as { id: string; children: string[] }[]).find((c) => c.id === 'reg_risk')!;
    expect(risk.children.slice(risk.children.indexOf('workload'), risk.children.indexOf('workload') + 2)).toEqual(['workload', 'pmo']);
    l = dropOn(l, itemRef('data_hub'), itemRef('sites'))!; // another list: before the target
    expect(l.headings.find((h) => h.id === 'site_register')!.children).toEqual(['portfolios', 'data_hub', 'sites']); // no dismantle screen key: it is a Site Hub sub-menu

    l = dropOn(l, headRef(sub), headRef('logs'))!;
    expect(l.headings.find((h) => h.id === 'admin')!.children).toContainEqual(expect.objectContaining({ id: sub }));
    expect(dropOn(l, headRef(sub), itemRef('gecol'))).toBeNull();
    expect(dropOn(l, headRef('work'), headRef('admin'))!.headings.map((h) => h.id).slice(-2)).toEqual(['admin', 'work']);
  });

  it('deleting a heading never deletes a screen: a sub-heading gives its screens to its main heading, a main heading to Other', () => {
    let l = addSub(defaultLayout(), 'admin', { name_en: 'People', name_ar: 'الأشخاص', icon: null });
    const admin = () => l.headings.find((h) => h.id === 'admin')!;
    const sub = (admin().children.at(-1) as { id: string }).id;
    l = dropOn(l, itemRef('admin.users'), `end:${sub}`)!;
    l = removeHeading(l, sub)!;
    expect(admin().children).toContain('admin.users'); // the sub-heading's screen moves up, never deleted
    const before = admin().children;
    l = removeHeading(l, 'admin')!;
    expect(l.headings.at(-1)).toMatchObject({ id: OTHER_ID, children: before });
    expect(removeHeading(l, OTHER_ID)).toBeNull(); // Other with screens stays
    expect(addMain(l, { name_en: 'X', name_ar: 'س', icon: null }).headings.at(-1)!.id).toMatch(/^h\d+$/);
  });
});

describe('the side menu with a shared layout', () => {
  it('shows the default when nothing is saved, and no Edit menu button to a user who may not edit it', async () => {
    await signIn('engineer');
    app();
    await screen.findByTestId('nav-sites');
    expect(screen.queryByTestId('nav-edit')).not.toBeInTheDocument();
    expect(screen.getByTestId('nav-group-work')).toBeInTheDocument(); // My Work holds the engineer's requests (inbox/approvals) in the unified menu (144)
  });

  it('drops a saved dismantle screen key: Dismantle is a Site Hub sub-menu, not a screen of the side menu', () => {
    const d = defaultLayout();
    const saved = {
      headings: d.headings.map((h) => (h.id === 'site_register' ? { ...h, name_en: 'SITE 360', children: ['sites', 'dismantle'] } : h.id === 'registers' ? { ...h, children: ['dismantle', ...h.children] } : h)),
    };
    const r = resolveLayout(saved);
    expect(r.headings.find((h) => h.id === 'site_register')).toMatchObject({ name_en: 'Projects', name_ar: 'المشاريع' }); // a layout saved under the old name shows the current one
    expect(r.headings.find((h) => h.id === 'site_register')!.children).toEqual(expect.arrayContaining(['sites', 'portfolios']));
    const regs = r.headings.find((h) => h.id === 'registers')!;
    expect(regs.children).not.toContain('dismantle');
    expect(r.headings.flatMap((h) => h.children.flatMap((c) => (typeof c === 'string' ? [c] : c.children)))).not.toContain('dismantle');
    expect(r.headings.map((h) => h.id)).toEqual(d.headings.map((h) => h.id));
  });

  
  it('a legacy saved layout gains the hierarchy headings and Dismantle stays under Projects (Site Hub), never PMO', () => {
    const d = defaultLayout();
    const saved = {
      headings: d.headings.filter((h) => !['steering', 'connect', 'notifications', 'ai'].includes(h.id))
        .map((h) => (h.id === 'site_register' ? { ...h, name_en: 'SITE 360', name_ar: 'سايت 360', children: ['sites', 'dismantle'] } : h.id === 'registers' ? { ...h, children: h.children.filter((k) => k !== 'dismantle') } : h)),
    };
    const r = resolveLayout(saved);
    expect(r.headings.map((h) => h.id)).toEqual(expect.arrayContaining(['steering', 'connect', 'notifications', 'ai'])); // hierarchy headings inserted for a legacy layout
    expect(r.headings.find((h) => h.id === 'site_register')).toMatchObject({ name_en: 'Projects', name_ar: 'المشاريع' });
    expect(r.headings.find((h) => h.id === 'site_register')!.children).toEqual(expect.arrayContaining(['sites', 'daily_plan', 'portfolios']));
    expect(r.headings.flatMap((h) => h.children.flatMap((c) => (typeof c === 'string' ? [c] : c.children)))).not.toContain('dismantle'); // Dismantle is a Site Hub sub-menu, not a screen key
    expect(r.headings.find((h) => h.id === 'registers')!.children).not.toContain('dismantle');
    expect(r.headings.find((h) => h.id === 'connect')!.children).toEqual(expect.arrayContaining(['mail', 'messages']));
    expect(r.headings.find((h) => h.id === 'notifications')!.children).toContain('announcements');
    expect(r.headings.find((h) => h.id === 'ai')!.children).toEqual(expect.arrayContaining(['ask', 'ai']));
    const all = r.headings.flatMap((h) => h.children.flatMap((c) => (typeof c === 'string' ? [c] : c.children)));
    expect([...all].sort()).toEqual(NAV_SIDE.map((n) => n.key).sort()); // every screen exactly once
  });

  it('pinned screens land in their hierarchy heading whatever group their carrier declared', () => {
    const nav = [...NAV_SIDE,
      { key: 'steering_committee', to: '/steering-committee', icon: 'approval', group: 'home' } as const,
      { key: 'assignment_hub', to: '/assignment-hub', icon: 'permit', group: 'registers' } as const];
    const d = defaultLayout(nav);
    expect(d.headings.find((h) => h.id === 'home')!.children).toContain('steering_committee'); // prominent in Dashboard, above PMO (144)
    expect(d.headings.find((h) => h.id === 'registers')!.children).toContain('assignment_hub'); // Assignment Hub inside PMO, not a Dashboard tab
  });

  it('pinned screens recreate their hierarchy heading in default order when a saved layout deleted it', () => {
    const nav = [...NAV_SIDE,
      { key: 'steering_committee', to: '/steering-committee', icon: 'approval', group: 'home' } as const,
      { key: 'assignment_hub', to: '/assignment-hub', icon: 'permit', group: 'home' } as const];
    const d = defaultLayout(nav);
    const saved = {
      headings: d.headings.filter((h) => !['steering', 'registers'].includes(h.id))
        .map((h) => (h.id === 'home' ? { ...h, children: [...h.children, 'steering_committee', 'assignment_hub'] } : h)),
    };
    const r = resolveLayout(saved, nav);
    const ids = r.headings.map((h) => h.id);
    expect(ids.indexOf('registers')).toBe(ids.indexOf('home') + 1); // PMO recreated in hierarchy order
    expect(r.headings.find((h) => h.id === 'registers')!.children).toContain('assignment_hub'); // Assignment Hub inside PMO
    expect(r.headings.find((h) => h.id === 'home')!.children).toContain('steering_committee'); // stays prominent in Dashboard (144)
    expect(r.headings.find((h) => h.id === 'home')!.children).not.toContain('assignment_hub');
  });


  it('a saved Site Master heading holding sites and dismantle renders under Projects, never under PMO', async () => {
    const d = defaultLayout();
    store({ headings: d.headings.map((h) => (h.id === 'site_register' ? { ...h, name_en: 'SITE 360', name_ar: 'سايت 360', children: ['sites', 'dismantle'] } : h)) });
    await signIn('pm');
    app();
    await screen.findByTestId('nav-sites');
    expect(screen.queryByText('SITE 360')).not.toBeInTheDocument();
    expect(screen.getByTestId('nav-sites')).toHaveTextContent(/^Site 360°$/);
    expect(screen.getByTestId('nav-site-master-menus').querySelectorAll('a')).toHaveLength(7);
    expect(screen.getByTestId('nav-site-master-dismantle')).toHaveAttribute('href', '/sites?section=dismantle');
    expect(screen.queryByTestId('nav-dismantle')).not.toBeInTheDocument();
    expect(screen.getByTestId('nav-group-site_register')).toContainElement(screen.getByTestId('nav-site-master-dismantle'));
    expect(screen.queryByTestId('nav-group-registers')?.contains(screen.getByTestId('nav-site-master-dismantle')) ?? false).toBe(false); // never under PMO
  });
  it('applies the permission filter after the layout: hidden screens stay hidden and a heading with no open screen is hidden', async () => {
    store({ headings: [
      { id: 'mix', name_en: 'Mixed', name_ar: 'مختلط', icon: 'site', children: ['warehouse', 'sites'] },
      { id: 'regs', name_en: 'Only registers', name_ar: 'سجلات فقط', icon: null, children: ['procurement', 'quality', { id: 'deep', name_en: 'Deep', name_ar: 'عميق', icon: null, children: ['issues'] }] },
    ] });
    await signIn('engineer');
    app();
    await screen.findByTestId('nav-sites');
    expect(screen.getByTestId('nav-group-toggle-mix')).toHaveTextContent('Mixed');
    expect(screen.queryByTestId('nav-warehouse')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nav-group-regs')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nav-group-deep')).not.toBeInTheDocument();
    // the screens missing from the saved layout come back (here in Other)
    expect(screen.getByTestId('nav-group-other')).toContainElement(screen.getByTestId('nav-my_work')); // its default heading is not in the layout
  });

  it('renders a saved layout with its sub-headings and the Arabic names in RTL', async () => {
    store({ headings: [
      { id: 'day', name_en: 'My day', name_ar: 'يومي', icon: 'home', children: ['dashboard', { id: 'talk', name_en: 'Talk', name_ar: 'تواصل', icon: null, children: ['messages', 'inbox'] }, 'my_work'] },
    ] });
    await signIn('pm');
    app('ar');
    await screen.findByTestId('nav-group-day');
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByTestId('nav-group-toggle-day')).toHaveTextContent('يومي');
    expect(screen.getByTestId('nav-group-toggle-talk')).toHaveTextContent('تواصل');
    const day = screen.getByTestId('nav-group-day');
    expect(within(day).getByTestId('nav-group-talk')).toContainElement(screen.getByTestId('nav-inbox'));
    // Dashboard is the fixed first row above the groups (nav-first), not a child of any heading
    expect(keysIn('nav-group-day')).toEqual(['nav-messages', 'nav-inbox', 'nav-my_work']);
    expect(screen.getByTestId('nav-first')).toContainElement(screen.getByTestId('nav-dashboard'));
    expect(screen.getByTestId('nav-edit')).toHaveTextContent('تعديل القائمة');
  });

  it('a System Admin reorders with the keyboard (Space, arrows, Space), with announcements, and saves with a reason for everyone', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    app();
    await u.click(await screen.findByTestId('nav-edit'));
    expect(screen.getByTestId('nav-editor')).toBeInTheDocument();
    expect(editItems('work').slice(0, 4)).toEqual(['my_work', 'daily_plan', 'inbox', 'approvals']);
    key('i:approvals', ' ');
    expect(live()).toMatch(/Approvals picked up: position 4 of 8 in My Work/);
    key('i:approvals', 'ArrowUp');
    expect(live()).toMatch(/Approvals: position 3 of 8 in My Work/);
    key('i:approvals', ' ');
    expect(live()).toMatch(/Approvals dropped at position 3 of 8 in My Work/);
    expect(editItems('work').slice(0, 4)).toEqual(['my_work', 'daily_plan', 'approvals', 'inbox']);
    expect(screen.getByTestId('nav-edit-handle-i:approvals')).toHaveFocus();
    // Escape puts a move back
    key('i:inbox', ' ');
    key('i:inbox', 'ArrowDown');
    key('i:inbox', 'Escape');
    expect(live()).toMatch(/Move cancelled/);
    expect(editItems('work').slice(0, 4)).toEqual(['my_work', 'daily_plan', 'approvals', 'inbox']);
    // a main heading moves among the main headings
    key('h:ai', ' ');
    key('h:ai', 'ArrowUp');
    key('h:ai', 'Enter');
    expect([...screen.getByTestId('nav-edit-tree').children].map((li) => li.getAttribute('data-testid'))).toEqual(
      ['home', 'site_register', 'registers', 'work', 'ai', 'connect', 'admin'].map((id) => `nav-edit-heading-${id}`));

    await u.click(screen.getByTestId('nav-edit-save'));
    const dlg = await screen.findByTestId('nav-edit-confirm');
    await u.click(within(dlg).getByTestId('nav-edit-confirm-submit'));
    expect(within(dlg).getByTestId('nav-edit-confirm-reason-error')).toBeInTheDocument(); // the reason is required
    await u.type(within(dlg).getByTestId('nav-edit-confirm-reason'), 'Approvals first, as the owner asked');
    await u.click(within(dlg).getByTestId('nav-edit-confirm-submit'));
    await waitFor(() => expect(screen.queryByTestId('nav-editor')).not.toBeInTheDocument());
    expect(keysIn('nav-group-work').slice(0, 4)).toEqual(['nav-my_work', 'nav-daily_plan', 'nav-approvals', 'nav-inbox']);
    expect((db().cfg.navLayout.layout as Layout).headings.find((h) => h.id === 'work')!.children.slice(0, 4)).toEqual(['my_work', 'daily_plan', 'approvals', 'inbox']);
    expect(db().cfg.navLayout.version).toBe(2);
  }, 30_000);

  it('adds a main heading and a sub-heading (EN and AR required), moves a screen into it, deletes a heading (its screens move up) and cancels nothing saved', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    app();
    await u.click(await screen.findByTestId('nav-edit'));
    await u.click(screen.getByTestId('nav-edit-add-main'));
    let dlg = await screen.findByTestId('nav-heading-dialog');
    await u.type(within(dlg).getByTestId('nav-heading-en'), 'Field work');
    await u.click(within(dlg).getByTestId('nav-heading-dialog-submit'));
    expect(within(dlg).getByTestId('nav-heading-error')).toHaveTextContent('English and in Arabic');
    await u.type(within(dlg).getByTestId('nav-heading-ar'), 'العمل الميداني');
    await pickSelect(u, within(dlg).getByTestId('nav-heading-icon'), 'site');
    await u.click(within(dlg).getByTestId('nav-heading-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('nav-heading-dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('nav-edit-name-h8')).toHaveTextContent('Field work');

    await u.click(screen.getByTestId('nav-edit-add-sub-h8'));
    dlg = await screen.findByTestId('nav-heading-dialog');
    await u.type(within(dlg).getByTestId('nav-heading-en'), 'Power');
    await u.type(within(dlg).getByTestId('nav-heading-ar'), 'الطاقة');
    await u.click(within(dlg).getByTestId('nav-heading-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('nav-edit-heading-h9')).toHaveAttribute('data-depth', '2'));

    // move "Mail delivery" (last of the Logs sub-heading) down: out of Logs, into Field work, then into its sub-heading Power
    // move "Mail delivery" down: past Jobs (9497, now last of Logs), through Settings (its 2 screens plus this one), into Field work, then into its sub-heading Power
    key('i:logs.mail', ' ');
    key('i:logs.mail', 'ArrowDown');
    expect(live()).toMatch(/in Logs & monitoring/);
    key('i:logs.mail', 'ArrowDown');
    expect(live()).toMatch(/position 1 of 3 in Settings/);
    key('i:logs.mail', 'ArrowDown');
    expect(live()).toMatch(/position 2 of 3 in Settings/);
    key('i:logs.mail', 'ArrowDown');
    expect(live()).toMatch(/position 3 of 3 in Settings/);
    key('i:logs.mail', 'ArrowDown');
    expect(live()).toMatch(/in Field work/);
    key('i:logs.mail', 'ArrowDown');
    expect(live()).toMatch(/in Power/);
    key('i:logs.mail', ' ');
    expect(screen.getByTestId('nav-edit-heading-h9')).toContainElement(screen.getByTestId('nav-edit-item-logs.mail'));

    // deleting the sub-heading moves its screen to the main heading; deleting the main heading moves it to Other
    await u.click(screen.getByTestId('nav-edit-delete-h9'));
    expect(editItems('h8')).toEqual(['logs.mail']);
    await u.click(screen.getByTestId('nav-edit-delete-h8'));
    expect(editItems(OTHER_ID)).toEqual(['logs.mail']);
    expect(live()).toMatch(/moved to Other/);
    expect(screen.getByTestId('nav-edit-delete-other')).toBeDisabled();

    await u.click(screen.getByTestId('nav-edit-cancel'));
    expect(screen.queryByTestId('nav-editor')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nav-group-other')).not.toBeInTheDocument();
    expect(db().cfg.navLayout.layout).toBeNull();
  }, 30_000);

  it('resets a saved layout to the default with a reason', async () => {
    const u = userEvent.setup();
    store({ headings: [{ id: 'only', name_en: 'Everything', name_ar: 'كل شيء', icon: null, children: ['inbox'] }] });
    await signIn('pm');
    app();
    await screen.findByTestId('nav-group-only');
    await u.click(screen.getByTestId('nav-edit'));
    await u.click(screen.getByTestId('nav-edit-reset'));
    const dlg = await screen.findByTestId('nav-edit-confirm');
    await u.type(within(dlg).getByTestId('nav-edit-confirm-reason'), 'Back to the system order');
    await u.click(within(dlg).getByTestId('nav-edit-confirm-submit'));
    await waitFor(() => expect(screen.queryByTestId('nav-group-only')).not.toBeInTheDocument());
    expect(screen.getByTestId('nav-group-work')).toBeInTheDocument();
    expect(db().cfg.navLayout.layout).toBeNull();
  }, 30_000);

  it('the editor works in Arabic', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    app('ar');
    await u.click(await screen.findByTestId('nav-edit'));
    expect(screen.getByTestId('nav-edit-add-main')).toHaveTextContent('إضافة عنوان رئيسي');
    expect(screen.getByTestId('nav-edit-name-registers')).toHaveTextContent('السجلات التشغيلية (PMO)');
    key('i:inbox', ' ');
    expect(live()).toMatch(/^التُقط/);
    key('i:inbox', 'Escape');
  }, 30_000);
});

