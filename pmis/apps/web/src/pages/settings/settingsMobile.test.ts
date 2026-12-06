import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Static check (SL-2 mobile): non-security Settings tables scroll sideways inside their card instead of widening the page, and the sticky bar clears the mobile tab bar.
const src = (f: string) => readFileSync(join(__dirname, f), 'utf8');
const FILES = ['AlertRules', 'AutomationCentre', 'CustomRegisters', 'DashboardSettings', 'ExportSchedules', 'GecolHlcCounts', 'Imports', 'KanbanWip', 'MatrixCoverage', 'OutboundSettings', 'RecycleBin', 'SequenceSettings', 'StructureByTemplate', 'WorkflowStructure'];

describe('Settings screens on a narrow screen', () => {
  it.each(FILES)('%s uses ResponsiveTable for every table', (f) => {
    const s = src(`${f}.tsx`);
    expect(s).not.toContain('<table');
    expect(s).toContain('<ResponsiveTable');
  });
  it('the sticky Save bar sits above the mobile tab bar only when it is on', () => {
    expect(src('SettingsShell.tsx')).toContain('settings-bar-sticky');
    expect(readFileSync(join(__dirname, '../../styles/index.css'), 'utf8')).toContain(':root[data-tabbar] .settings-bar-sticky');
  });
});
