import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Static check (SL-2 mobile): non-security Settings tables scroll sideways inside their card instead of widening the page, and the sticky bar clears the mobile tab bar.
const src = (f: string) => readFileSync(`src/pages/settings/${f}.tsx`, 'utf8');
const FILES = ['AlertRules', 'AutomationCentre', 'CustomRegisters', 'DashboardSettings', 'ExportSchedules', 'GecolHlcCounts', 'Imports', 'KanbanWip', 'MatrixCoverage', 'OutboundSettings', 'RecycleBin', 'SequenceSettings', 'StructureByTemplate', 'WorkflowStructure'];

describe('Settings screens on a narrow screen', () => {
  it.each(FILES)('%s wraps every table in a sideways scroll box that a keyboard can focus', (f) => {
    const s = src(`${f}`);
    const tables = s.split('<table').length - 1;
    expect(tables).toBeGreaterThan(0);
    // a11y: the scroll box is tabbable so a keyboard-only user can scroll the wide table
    expect(s.split('<div className="overflow-x-auto" tabIndex={0}><table').length - 1).toBe(tables);
  });
  it('the sticky Save bar sits above the mobile tab bar below md', () => {
    expect(src('SettingsShell')).toMatch(/sticky bottom-\[calc\(4rem\+env\(safe-area-inset-bottom\)\)\][^"]*md:bottom-0/);
  });
});
