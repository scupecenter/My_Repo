import { describe, expect, it, vi } from 'vitest';
import { DocumentEngineService } from '../src/document-lifecycle/document-engine.service';
import { unifiedScheduler } from '../src/jobs/unified-scheduler';
import { DOCUMENT_ENGINE_DEFAULTS } from '../src/document-lifecycle/document-engine.rules';
import {
  FakeDb, UNIT_UUID, UNIT_UUID2, adminAuth, fakeAccess, fakeCallDoor, fakeConfig,
} from './unit-door-fakes';

/**
 * The document-engine facade over fake doors: settings switches, the
 * preview/approval/rollback gates, job recording and scheduled exports run
 * for real; the legacy doors behind it are recording fakes.
 */
function setup(over: {
  settings?: Record<string, unknown>;
  jobs?: unknown[];
  schedules?: unknown[];
  due?: unknown[];
  batch?: Record<string, unknown>;
  run?: Record<string, unknown>;
  hasGrant?: boolean;
  exportStart?: unknown;
  legacySchedulesFail?: boolean;
} = {}) {
  const db = new FakeDb((call) => {
    const t = call.text;
    if (t.includes('document_engine_settings_json')) {
      return [{ j: { version: 2, can_edit: true, ...over.settings } }];
    }
    if (t.includes('document_engine_jobs_json')) return [{ j: { items: over.jobs ?? [] } }];
    if (t.includes('document_engine_schedules_json')) return [{ j: { items: over.schedules ?? [] } }];
    if (t.includes('document_engine_schedules_due')) return [{ j: over.due ?? [] }];
    if (t.includes('pg_try_advisory_xact_lock')) return [{ ok: true }];
    if (t.includes('register_fields')) return [{ code: 'title', import_aliases: ['Title', 'العنوان'] }];
    if (t.includes('FROM users')) return [{ employee_id: 'E-1' }];
    return [{ j: { id: UNIT_UUID } }];
  });
  const access = fakeAccess({ hasGrant: async () => over.hasGrant ?? true });
  const templates = {
    list: vi.fn(async () => ({ items: [{ template_id: 'issues' }] })),
    download: vi.fn(async () => ({ buffer: Buffer.from('xlsx'), fileName: 'issues.xlsx' })),
    current: vi.fn(async () => null),
    build: vi.fn(async () => Buffer.from('cleaned')),
  };
  const imports = {
    upload: vi.fn(async () => ({ id: UNIT_UUID, status: 'validated' })),
    getBatchOrUpload: vi.fn(async () => over.batch ?? { id: UNIT_UUID, status: 'validated' }),
    listRows: vi.fn(async () => ({
      items: [{ action: 'create' }, { action: 'update' }, { action: 'skip' }],
      page: { total: 3 },
    })),
    submit: vi.fn(async () => ({ id: UNIT_UUID, status: 'in_review' })),
    decide: vi.fn(async () => ({ id: UNIT_UUID, status: 'applied' })),
    revert: vi.fn(async () => ({ id: UNIT_UUID, status: 'rolled_back' })),
  };
  const masterImport = {
    upload: vi.fn(async () => ({ id: UNIT_UUID2, status: 'preview' })),
    getRun: vi.fn(async () => over.run ?? { id: UNIT_UUID2, status: 'validated' }),
    listDiffs: vi.fn(async () => ({ items: [{ action: 'create' }], page: { total: 1 } })),
    apply: vi.fn(async () => ({ id: UNIT_UUID2, status: 'applied' })),
  };
  const exportDoor = {
    kinds: vi.fn(() => ({ items: [{ key: 'register_csv' }, { key: 'report_pdf' }] })),
    start: vi.fn(async (...args: unknown[]) => {
      const onStarted = args[4] as ((go: () => void) => void) | undefined;
      onStarted?.(() => undefined);
      return over.exportStart ?? { mode: 'async', job: { id: UNIT_UUID } };
    }),
    list: vi.fn(async () => ({ items: [] })),
    download: vi.fn(async () => ({ file: 'stream', headers: { 'content-type': 'text/csv' } })),
  };
  const exportSchedules = {
    list: vi.fn(async () => {
      if (over.legacySchedulesFail) throw new Error('legacy down');
      return { items: [{ id: 'legacy-1' }] };
    }),
  };
  const importProfiles = { profiles: vi.fn(() => [{ key: 'issues' }]) };
  const runs = { start: vi.fn(async () => 'run-1'), finish: vi.fn(async () => undefined) };
  const svc = new DocumentEngineService(
    fakeCallDoor(db), access, templates as never, imports as never, masterImport as never,
    exportDoor as never, exportSchedules as never, importProfiles as never, runs as never,
    fakeConfig());
  return { db, access, templates, imports, masterImport, exportDoor, runs, svc };
}

const file = { buffer: Buffer.from('xlsx'), originalname: 'filled.xlsx', size: 4 } as never;
const seenJob = (refKind: string, refId: string, stage = 'preview') => ({
  id: UNIT_UUID2, ref_kind: refKind, ref_id: refId, stage, kind: 'import',
  detail: { preview_seen_at: '2027-01-01T00:00:00Z' }, updated_at: new Date().toISOString(),
});

describe('DocumentEngineService settings and catalogue (unit)', () => {
  it('settings merge the stored value over defaults with version and can_edit', async () => {
    const { svc } = setup({ settings: { max_preview_rows: 50 } });
    await expect(svc.settings()).resolves.toMatchObject({
      enabled: true, max_preview_rows: 50, version: 2, can_edit: true,
    });
  });

  it('saveSettings writes through the one settings door, audits and reads back', async () => {
    const { svc, db, access } = setup();
    const body = { reason: 'unit test change', ...DOCUMENT_ENGINE_DEFAULTS };
    await expect(svc.saveSettings('"2"', body)).resolves.toMatchObject({ version: 2 });
    expect(access.gates).toContainEqual(['settings', 'edit']);
    expect(db.callsTo('admin_save_setting')).toHaveLength(1);
    expect(db.callsTo('log_audit_write')).toHaveLength(1);
    await expect(svc.saveSettings(undefined, body)).rejects.toThrow();
    await expect(svc.saveSettings('"2"', { reason: 'x' })).rejects.toThrow();
  });

  it('catalogue fronts templates, profiles, kinds and every legacy door', async () => {
    const { svc } = setup();
    const out = await svc.catalogue(adminAuth);
    expect(out.templates).toEqual([{ template_id: 'issues' }]);
    expect(out.import_profiles).toEqual([{ key: 'issues' }]);
    expect(out.export_kinds).toEqual([{ key: 'register_csv' }, { key: 'report_pdf' }]);
    expect((out.legacy_doors as unknown[]).length).toBe(8);
    expect(out.lifecycle).toContain('rolled_back');
  });

  it('a switched-off engine refuses every door with 403 before touching it', async () => {
    const { svc, templates, imports } = setup({ settings: { enabled: false } });
    await expect(svc.generateTemplate(adminAuth, 'issues', null, {})).rejects.toMatchObject({ status: 403 });
    await expect(svc.uploadImport(adminAuth, file, {}, undefined)).rejects.toMatchObject({ status: 403 });
    expect(templates.download).not.toHaveBeenCalled();
    expect(imports.upload).not.toHaveBeenCalled();
    const partial = setup({ settings: { import_enabled: false } });
    await expect(partial.svc.previewImport(adminAuth, UNIT_UUID, {})).rejects.toMatchObject({ status: 403 });
  });
});

describe('DocumentEngineService import lifecycle (unit)', () => {
  it('generate/upload record unified jobs and return the door answers', async () => {
    const { svc, db } = setup();
    await expect(svc.generateTemplate(adminAuth, 'issues', '203.0.113.1', { prefill: true }))
      .resolves.toMatchObject({ fileName: 'issues.xlsx' });
    await expect(svc.uploadImport(adminAuth, file, {}, 'req-1'))
      .resolves.toMatchObject({ status: 'validated', document_engine_job: { id: UNIT_UUID } });
    await expect(svc.uploadMaster(adminAuth, file, 'req-2'))
      .resolves.toMatchObject({ status: 'preview' });
    expect(db.callsTo('document_engine_job_record').length).toBe(3);
  });

  it('preview caps rows at the setting, marks the preview and summarises the diff', async () => {
    const { svc, imports, db } = setup({ settings: { max_preview_rows: 2 } });
    const out = await svc.previewImport(adminAuth, UNIT_UUID, { limit: 999 });
    expect(imports.listRows).toHaveBeenCalledWith(adminAuth, UNIT_UUID, { limit: 2 });
    expect(out.diff).toMatchObject({ rows: 3 });
    expect(db.callsTo('document_engine_job_record')).toHaveLength(1);
    const master = setup();
    await expect(master.svc.masterRun(adminAuth, UNIT_UUID2)).resolves.toMatchObject({ status: 'validated' });
    await expect(master.svc.masterDiffs(adminAuth, UNIT_UUID2, {}))
      .resolves.toMatchObject({ diff: { rows: 1 } });
  });

  it('submit refuses before preview and proceeds after it', async () => {
    const unseen = setup();
    await expect(unseen.svc.submitImport(adminAuth, UNIT_UUID, '"1"'))
      .rejects.toMatchObject({ status: 409 });
    expect(unseen.imports.submit).not.toHaveBeenCalled();

    const seen = setup({ jobs: [seenJob('import_batch', UNIT_UUID)] });
    await expect(seen.svc.submitImport(adminAuth, UNIT_UUID, '"1"'))
      .resolves.toMatchObject({ status: 'in_review' });
    expect(seen.db.callsTo('document_engine_job_stage')).toHaveLength(1);
  });

  it('decide enforces preview and approval gates per action', async () => {
    const seen = () => setup({ jobs: [seenJob('import_batch', UNIT_UUID)] });
    // Approve straight from the staged preview: approval gate refuses.
    await expect(seen().svc.decideImport(adminAuth, UNIT_UUID, '"1"', { action: 'approve' }))
      .rejects.toMatchObject({ status: 409 });
    // Direct admin approval never skips the level.
    await expect(seen().svc.decideImport(adminAuth, UNIT_UUID, '"1"', { action: 'admin_approve' }))
      .rejects.toMatchObject({ status: 403 });
    // A submitted batch may be approved; a reject action skips both gates.
    const submitted = setup({
      jobs: [seenJob('import_batch', UNIT_UUID)],
      batch: { id: UNIT_UUID, status: 'in_review' },
    });
    await expect(submitted.svc.decideImport(adminAuth, UNIT_UUID, '"1"', { action: 'approve' }))
      .resolves.toMatchObject({ status: 'applied' });
    await expect(setup().svc.decideImport(adminAuth, UNIT_UUID, '"1"', { action: 'reject' }))
      .resolves.toMatchObject({ status: 'applied' });
    await expect(setup().svc.decideImport(adminAuth, UNIT_UUID, '"1"', null))
      .resolves.toMatchObject({ status: 'applied' });
  });

  it('rollback honours the switch and the window', async () => {
    const applied = { ...seenJob('import_batch', UNIT_UUID, 'applied'), detail: { applied_at: new Date().toISOString() } };
    await expect(setup({ jobs: [applied] }).svc.rollbackImport(adminAuth, UNIT_UUID, '"1"', {}))
      .resolves.toMatchObject({ status: 'rolled_back' });

    const old = {
      ...seenJob('import_batch', UNIT_UUID, 'applied'),
      detail: { applied_at: new Date(Date.now() - 1000 * 3600_000).toISOString() },
    };
    await expect(setup({ jobs: [old] }).svc.rollbackImport(adminAuth, UNIT_UUID, '"1"', {}))
      .rejects.toMatchObject({ status: 409 });
    await expect(setup({ settings: { allow_rollback: false }, jobs: [applied] })
      .svc.rollbackImport(adminAuth, UNIT_UUID, '"1"', {})).rejects.toMatchObject({ status: 403 });
    // No job record: the batch upload time is the fallback apply time.
    const fallback = setup({ batch: { id: UNIT_UUID, status: 'applied', uploaded_at: new Date().toISOString() } });
    await expect(fallback.svc.rollbackImport(adminAuth, UNIT_UUID, '"1"', {}))
      .resolves.toMatchObject({ status: 'rolled_back' });
  });

  it('applyMaster gates on preview and refuses direct approval while approval is required', async () => {
    await expect(setup().svc.applyMaster(adminAuth, UNIT_UUID2, '"1"', {}))
      .rejects.toMatchObject({ status: 409 });
    const seen = setup({ jobs: [seenJob('master_import_run', UNIT_UUID2)] });
    await expect(seen.svc.applyMaster(adminAuth, UNIT_UUID2, '"1"',
      { historical_load: { approve_directly: true } })).rejects.toMatchObject({ status: 403 });
    await expect(seen.svc.applyMaster(adminAuth, UNIT_UUID2, '"1"', {}))
      .resolves.toMatchObject({ status: 'applied' });
  });
});

describe('DocumentEngineService wizard previews (unit)', () => {
  it('mappingPreview matches exact and alias headers and counts the rest', async () => {
    const { svc } = setup();
    const out = await svc.mappingPreview(adminAuth, {
      columns: [
        { code: 'title', header: 'Title' },
        { code: 'status', header: 'Status' },
        { code: 'owner', header: 'Owner name' },
      ],
      source_headers: ['العنوان', 'Status'],
      aliases: { title: ['العنوان'] },
    });
    expect(out.matched).toBe(2);
    expect(out.unmatched).toBe(1);
  });

  it('cleanupPreview cleans cells, suggests list options and truncates at the cap', async () => {
    const { svc } = setup({ settings: { max_preview_rows: 1 } });
    const out = await svc.cleanupPreview(adminAuth, {
      columns: [
        { code: 'title', header: 'Title' },
        { code: 'state', header: 'State', type: 'list', options: ['open', 'closed'] },
      ],
      rows: [['  padded  ', 'opn'], ['second', 'open']],
    }) as { rows: { code: string; value: unknown; suggestions?: unknown[] }[][]; truncated: boolean };
    expect(out.truncated).toBe(true);
    expect(out.rows[0]?.[0]?.value).toBe('padded');
    expect(out.rows[0]?.[1]?.suggestions?.length).toBeGreaterThan(0);
  });

  it('wizard previews need the templates import grant', async () => {
    const { svc } = setup({ hasGrant: false });
    await expect(svc.mappingPreview(adminAuth, {
      columns: [{ code: 'title', header: 'Title' }], source_headers: ['Title'],
    })).rejects.toMatchObject({ status: 403 });
  });

  it('wizard analyse/file refuse a missing file, unknown template and non-register kind', async () => {
    const { svc, templates } = setup();
    await expect(svc.wizardAnalyse(adminAuth, 'issues', undefined, { mode: 'analyse' }, undefined))
      .rejects.toThrow();
    await expect(svc.wizardAnalyse(adminAuth, 'issues', file, { mode: 'analyse' }, undefined))
      .rejects.toThrow();
    templates.current.mockResolvedValue({
      template_id: 'master', is_active: true, kind: 'master', register_key: null, columns: [],
    } as never);
    await expect(svc.wizardFile(adminAuth, 'master', file, { mode: 'file' }, undefined))
      .rejects.toThrow();
    templates.current.mockResolvedValue({
      template_id: 'issues', is_active: false, kind: 'register', register_key: 'issues', columns: [],
    } as never);
    await expect(svc.wizardAnalyse(adminAuth, 'issues', file, { mode: 'analyse' }, undefined))
      .rejects.toThrow();
  });
});

describe('DocumentEngineService exports and schedules (unit)', () => {
  it('start/list/download go through the export door and record the job', async () => {
    const { svc, exportDoor } = setup();
    await expect(svc.startExport(adminAuth, { kind: 'register_csv' }, 'key-1', 'req', () => undefined))
      .resolves.toMatchObject({ mode: 'async' });
    await expect(svc.listExports(adminAuth, {})).resolves.toEqual({ items: [] });
    await expect(svc.downloadExport(adminAuth, UNIT_UUID))
      .resolves.toMatchObject({ headers: { 'content-type': 'text/csv' } });
    expect(exportDoor.start).toHaveBeenCalled();
    const sync = setup({ exportStart: { mode: 'sync', file: { file: Buffer.from('x'), name: 'a.csv', contentType: 'text/csv' } } });
    await expect(sync.svc.startExport(adminAuth, {}, undefined, undefined, () => undefined))
      .resolves.toMatchObject({ mode: 'sync' });
  });

  it('listSchedules keeps legacy schedules visible and survives their failure', async () => {
    await expect(setup({ schedules: [{ id: UNIT_UUID }] }).svc.listSchedules(adminAuth))
      .resolves.toEqual({ items: [{ id: UNIT_UUID }], legacy_export_schedules: [{ id: 'legacy-1' }] });
    await expect(setup({ legacySchedulesFail: true }).svc.listSchedules(adminAuth))
      .resolves.toMatchObject({ legacy_export_schedules: [] });
  });

  it('saveSchedule validates the kind and the minimum interval, then saves with next run', async () => {
    const { svc, db } = setup();
    const body = { name: 'Daily issues', export_kind: 'register_csv', cadence: 'daily', hour: 8 };
    await expect(svc.saveSchedule(adminAuth, body)).resolves.toEqual({ id: UNIT_UUID });
    const payload = JSON.parse(String(db.callsTo('document_engine_schedule_save')[0]?.values[0]));
    expect(payload.next_run_at).toMatch(/T/);
    await expect(svc.saveSchedule(adminAuth, { ...body, export_kind: 'nope' })).rejects.toThrow();
    const strict = setup({ settings: { schedule_min_interval_hours: 48 } });
    await expect(strict.svc.saveSchedule(adminAuth, body)).rejects.toThrow();
    await expect(svc.deleteSchedule(adminAuth, UNIT_UUID)).resolves.toEqual({ id: UNIT_UUID });
    await expect(svc.deleteSchedule(adminAuth, 'not-a-uuid')).rejects.toThrow();
  });

  const schedule = {
    id: UNIT_UUID, name: 'Daily issues', export_kind: 'register_csv', format: 'csv',
    params: {}, cadence: 'daily', hour: 8, minute: 0, weekday: null, month_day: null,
    tz_offset_minutes: 120, enabled: true, unattended: true,
    next_run_at: '2027-01-03T06:00:00Z', owner_id: UNIT_UUID2, version: 1,
  };

  it('runScheduleNow runs as the caller and refuses an unknown schedule', async () => {
    const { svc, exportDoor } = setup({ schedules: [schedule] });
    await expect(svc.runScheduleNow(adminAuth, UNIT_UUID, () => undefined))
      .resolves.toMatchObject({ schedule_id: UNIT_UUID, mode: 'async' });
    expect(exportDoor.start).toHaveBeenCalledWith(adminAuth,
      { kind: 'register_csv', format: 'csv', params: {} },
      expect.stringContaining('document-engine-manual-'), undefined, expect.any(Function));
    await expect(setup().svc.runScheduleNow(adminAuth, UNIT_UUID, () => undefined)).rejects.toThrow();
  });

  it('runDueSchedules starts due schedules as their owner, marks and advances them', async () => {
    const failing = { ...schedule, id: UNIT_UUID2, name: 'Broken' };
    const { svc, db, runs, exportDoor } = setup({ due: [schedule, failing] });
    exportDoor.start
      .mockImplementationOnce(async (...args: unknown[]) => {
        (args[4] as (go: () => void) => void)(() => undefined);
        return { mode: 'async', job: { id: UNIT_UUID } };
      })
      .mockRejectedValueOnce(new Error('export refused'));
    await expect(svc.runDueSchedules()).resolves.toBe(1);
    expect(db.callsTo('document_engine_schedule_mark')).toHaveLength(2);
    const marks = db.callsTo('document_engine_schedule_mark').map((c) => c.values);
    expect(marks[0]).toContain(UNIT_UUID);
    expect(marks[1]?.some((v) => typeof v === 'string' && v.includes('export refused'))).toBe(true);
    expect(runs.finish).toHaveBeenCalledWith('run-1', 'ok', 1, null);
    // A second call while one is in flight joins it instead of doubling.
    const again = setup({ due: [] });
    const p1 = again.svc.runDueSchedules();
    const p2 = again.svc.runDueSchedules();
    expect(p2).toBe(p1);
    await expect(p1).resolves.toBe(0);
  });

  it('listJobs/listAudit clamp the limit', async () => {
    const { svc, db } = setup();
    await svc.listJobs(adminAuth, { limit: 9999 });
    await svc.listAudit(adminAuth, { limit: 0 });
    await svc.listJobs(adminAuth, {});
    expect(db.callsTo('document_engine_jobs_json').map((c) => c.values[0])).toEqual([200, 50]);
    expect(db.callsTo('document_engine_audit_json')[0]?.values[0]).toBe(50);
  });

  it('bootstrap registers only with jobs on; destroy unregisters', () => {
    const register = vi.spyOn(unifiedScheduler, 'register');
    const unregister = vi.spyOn(unifiedScheduler, 'unregister');
    try {
      const off = setup();
      off.svc.onApplicationBootstrap();
      expect(register).not.toHaveBeenCalled();
      off.svc.onModuleDestroy();
      const on = new DocumentEngineService(
        fakeCallDoor(new FakeDb()), fakeAccess(), {} as never, {} as never, {} as never,
        {} as never, {} as never, {} as never, {} as never, fakeConfig({ jobsEnabled: true }));
      on.onApplicationBootstrap();
      expect(register).toHaveBeenCalledTimes(1);
      expect(register).toHaveBeenCalledWith(
        'document_engine_schedules', expect.any(Number), expect.any(Function));
      on.onModuleDestroy();
      expect(unregister.mock.calls.map((c) => c[0]))
        .toEqual(['document_engine_schedules', 'document_engine_schedules']);
    } finally {
      register.mockRestore();
      unregister.mockRestore();
    }
  });
});
