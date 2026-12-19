import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** C1-5 (migration 10280): the report layout designer as a settings panel. Pure checks, no database. */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '10280_report_designer_settings_panel', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '10280_report_designer_settings_panel.sql'), 'utf8');

describe('report designer migration 10280', () => {
  it('the migration and its db/sql mirror are byte-identical', () => {
    expect(mirror).toBe(migration);
  });
  it('seeds the designer switch OFF by default with the executive-cover template', () => {
    expect(migration).toContain(`'reports.designer'`);
    expect(migration).toContain(`"enabled": false`);
    expect(migration).toContain(`"default_template": "executive-cover"`);
    expect(migration).toContain(`settings_guarded_keys()`);
  });
  it('stores one layout per report, owned or shared-default, versioned', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS report_layout_designs');
    expect(migration).toContain('report_layout_designs_own_one');
    expect(migration).toContain('report_layout_designs_shared_one');
    expect(migration).toContain('version integer NOT NULL DEFAULT 1');
    expect(migration).toContain('print_layout');
  });
  it('validates elements as a settings list: kinds, numbered grid, spans, z-index, sizes', () => {
    for (const kind of ['text', 'image', 'table', 'chart', 'header', 'logo', 'footer']) expect(migration).toContain(`'${kind}'`);
    expect(migration).toContain('grid_row');
    expect(migration).toContain('grid_col');
    expect(migration).toContain('col_span');
    expect(migration).toContain('row_span');
    expect(migration).toContain('z_index');
    expect(migration).toContain('at most 200 elements');
    expect(migration).toContain(`'A4', 'A3', 'Letter'`);
  });
  it('is a settings panel, not a drag-and-drop canvas', () => {
    expect(migration).toContain('settings panel');
    expect(migration).toContain('No drag-and-drop is implemented anywhere');
    for (const impl of ['draggable', 'dragstart', 'dataTransfer', 'dragover', 'ondrop']) expect(migration).not.toContain(impl);
  });
  it('the shared default is written only by a System Admin, and every save is audited', () => {
    expect(migration).toContain('app_actor_is_system_admin()');
    expect(migration).toContain(`log_audit_write('report_layout_design_save'`);
    expect(migration).toContain(`log_audit_write('report_layout_design_delete'`);
    expect(migration).toContain(`log_audit_write('reports_designer_update'`);
  });
  it('the table is classified KEEP in the data-reset plan and the functions are closed to PUBLIC', () => {
    expect(migration).toContain(`data_reset_plan()`);
    expect(migration).toContain(`'report_layout_designs'`);
    expect(migration).toContain('REVOKE ALL ON FUNCTION');
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION');
    expect(migration).toContain('TO pmis_app');
    expect(migration).toContain('REVOKE ALL ON report_layout_designs FROM PUBLIC');
  });
  it('uses generic names only', () => {
    for (const name of [['GS','DN'].join(''), ['Al','-Jeel'].join(''), ['GE','COL'].join(''), ['HL','C'].join('')]) expect(migration).not.toContain(name);
  });
});
