import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Decision 11 (CI guard): a page or component that keeps an edit draft in local state (draft / form / dirty / edit / editing) must use the shared guard
// (lib/unsavedGuard or useReportDirty in a drawer), or be listed here with the reason it needs none. A new screen with an unsaved draft fails this test until it
// is wired or listed, so the guard cannot silently miss a screen.
const EXCLUDED: Record<string, string> = {
  'pages/PmoControl.tsx': 'per-family create/edit values saved explicitly through the board door; nothing typed is long-lived',
  'pages/PmoStrategies.tsx': 'strategy draft saved explicitly through its door; nothing typed is long-lived',
  'components/PlcRiskPanel.tsx': 'risk panel draft saved explicitly through its door; nothing typed is long-lived',
  'components/PmoPortfolioManager.tsx': 'portfolio draft saved explicitly through its door; nothing typed is long-lived',
  'components/PmoQualificationWaivers.tsx': 'waiver draft saved explicitly through its door; nothing typed is long-lived',
  'components/ProjectOrchestrationSettings.tsx': 'settings values saved explicitly per key with its own button; nothing typed is long-lived',
  'pages/Assignments.tsx': 'row selector for the edit-projects FormDialog, which guards its own typed input',
  'pages/CommitteePolicyReport.tsx': 'row selector for a FormDialog; the review draft lives inside the dialog, which guards its own typed input',
  'pages/ProjectLinks.tsx': 'row selector for FormDialogs (add, remove); the form drafts live inside the dialogs, which are guarded',
  'pages/logs/JobRuns.tsx': 'durable job settings draft saved explicitly with a reason; defaults are one click away and nothing typed is long-lived',
  'pages/PerfSettings.tsx': 'performance settings draft saved explicitly with a reason and step-up; defaults are one click away and nothing typed is long-lived',
  // the edit state only selects the row whose edit dialog is open: the dialog is a FormDialog, which guards its own typed input
  'components/AnnotatePhoto.tsx': 'arrows and circles drawn on a photo in a short in-memory step with explicit Use and Cancel buttons; nothing typed, redrawn in seconds (follow-up if wanted)',
  'pages/plans/PlanViewer.tsx': 'the draft is the in-progress drawing gesture between pointer-down and pointer-up only; pointer-up hands the points to a FormDialog, which guards its own typed input (same class as AnnotatePhoto)',
  'pages/settings/SiteMasterColumns.tsx': 'row selector for a FormDialog',
  'components/SiteHub.tsx': 'single cell edit, commits on blur or change',
  'components/FieldRegistersPanel.tsx': 'the Field mode entry form: a short step on a narrow screen with explicit Queue and Cancel buttons; the entry is queued on the device, nothing is typed into a long-lived draft',
  'pages/Field.tsx': 'the Field mode register entry/edit form: a short step on a narrow screen with explicit Queue and Cancel buttons; the entry is queued on the device, nothing is typed into a long-lived draft',
  'pages/DailyPlan.tsx': 'row selector for a FormDialog',
  'pages/PortfolioDetail.tsx': 'the edit state only opens the edit FormDialog, which guards its own typed input',
  'pages/Groups.tsx': 'the edit draft lives inside the group edit FormDialog, which guards its own typed input',
  'pages/TemplateMapping.tsx': 'row selector for a FormDialog',
  'pages/StaffRegistry.tsx': 'row selector and filters for FormDialogs (add, edit); the form drafts live inside the dialogs, which are guarded',
  'pages/Warehouse.tsx': 'row selector for a FormDialog; the cell editing state is the single-cell edit below',
  'pages/NewSite.tsx': 'the draft is the create dialog and is stored as a server draft (useDraft), so nothing is lost',
  // single cell edits commit on Enter or blur and cancel on Escape: there is no pending multi-field change to lose
  'components/InlineCell.tsx': 'single cell edit, commits on blur or Enter',
  'components/GridCellEditor.tsx': 'single cell edit, commits on blur or Enter',
  'components/WideTable.tsx': 'single cell edit, commits on blur or Enter',
  'components/TaskGrid.tsx': 'single cell edit, commits on blur or Enter',
  'components/SiteMasterGrid.tsx': 'single cell edit, commits on blur or Enter',
  'pages/Register.tsx': 'single cell edit, commits on blur or Enter',
  // view or display state, not data
  'pages/Dashboard.tsx': 'export format picker',
  'components/Sidebar.tsx': 'menu edit mode toggle; its layout editor is the Profile menu section, which is guarded',
  'components/TaskRegisterFields.tsx': 'edit mode toggle; each field commits on change',
  'components/SitesBulkEdit.tsx': 'the bulk edit runs inside a FormDialog',
  'components/AnnouncementPopup.tsx': 'drafts are per announcement and live inside the popup dialog',
  'components/CardTools.tsx': 'the editing flag only opens a small note panel (a note kept in this browser, 500 characters at most) with its own Save and Cancel buttons; nothing is sent to the server',
  // OPEN GAPS found by this scan, still to be wired (listed so the test stays honest; remove the entry when wired). None left: SlaRules and NavLayoutEditor are wired.
  'pages/settings/EntityKindsSettings.tsx': 'the draft seeds a FormDialog, which guards its own typed input',
  'pages/settings/LinkTypesSettings.tsx': 'the draft seeds a FormDialog, which guards its own typed input',
  'pages/settings/FileSourcesSettings.tsx': 'the draft seeds a FormDialog, which guards its own typed input',
  'pages/KnowledgeBase.tsx': 'the edit flag opens the article editor, a FormDialog, which guards its own typed input',
  'pages/settings/RecycleBin.tsx': 'row selector for a FormDialog',
  'components/VoiceNotes.tsx': 'a recording is a take the person keeps or discards with its own buttons, and the transcript is an inline field with its own Save and Cancel',
  'pages/settings/FinanceReadersPanel.tsx': 'the draft seeds a FormDialog, which guards its own typed input',
  'pages/settings/SettingsRegistry.tsx': 'the edit state is typed into a FormDialog, which guards its own typed input; the search and scope fields are view state',
  'pages/settings/ScopedSettings.tsx': 'the edit state holds the row typed into a FormDialog, which guards its own typed input; nothing else is drafted on the page (the scope tab and owner field are view state)',
  'components/PmoExportDialog.tsx': 'the options draft lives inside a FormDialog, which guards its own typed input; the site-package format is a radio selection and the started job is server state; nothing typed is lost when the dialog closes',
  'pages/PmoTailPages.tsx': 'per-key inline setting values, each saved explicitly with its own Save button; nothing typed is a long-lived multi-field draft',
  'components/ReportAskPanel.tsx': 'the draft state only holds the server-held Ask draft reference, version and returned definition; rounds are explicit sends and nothing typed is edited locally',
};
const DRAFT = /const \[(draft|form|dirty|edit|editing)[A-Za-z]*, set/;
const GUARDED = /unsavedGuard|useReportDirty/;
function files(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.tsx$/.test(n) && !/\.test\./.test(n)) out.push(p);
  }
  return out;
}

describe('unsaved-changes guard coverage (Decision 11)', () => {
  const root = join(__dirname, '..');
  const all = [...files(join(root, 'pages')), ...files(join(root, 'components'))].map((p) => p.slice(root.length + 1).replace(/\\/g, '/'));
  it('every screen with a local edit draft uses the guard or is listed with a reason', () => {
    const missing = all.filter((f) => {
      const s = readFileSync(join(root, f), 'utf8');
      return DRAFT.test(s) && !GUARDED.test(s) && !(f in EXCLUDED);
    });
    expect(missing).toEqual([]);
  });
  it('the exclusion list has no stale entries', () => {
    const stale = Object.keys(EXCLUDED).filter((f) => {
      if (!all.includes(f)) return true;
      const s = readFileSync(join(root, f), 'utf8');
      return !DRAFT.test(s) || GUARDED.test(s);
    });
    expect(stale).toEqual([]);
  });
});

