import { useTranslation } from 'react-i18next';

/**
 * The screens that draw phone cards (DS-3) and the column ids their cards use by default (Register screens are `register-<key>`, added by the admin by key).
 * Every StandardTable screen is listed here (an empty `lines` means the table's own `card` roles); the test in cardScreens.test.ts fails when a table is added without its key.
 */
export const CARD_SCREENS: { key: string; lines: string[] }[] = [
  { key: 'sites', lines: [] }, { key: 'sites-stream', lines: [] }, { key: 'sites-menu', lines: [] },
  { key: 'my-work', lines: ['site', 'ball'] }, { key: 'daily-plan', lines: ['planned_work', 'actual_work'] },
  { key: 'announcement-results', lines: [] }, { key: 'announcements', lines: [] }, { key: 'approvals', lines: [] },
  { key: 'assignments', lines: [] }, { key: 'audit-log', lines: [] }, { key: 'batch', lines: [] },
  { key: 'contractor-performance', lines: [] }, { key: 'dashboard', lines: [] }, { key: 'delegations', lines: [] },
  { key: 'export-log', lines: [] }, { key: 'export-schedules', lines: [] }, { key: 'field-changes', lines: [] },
  { key: 'health-jobs', lines: [] }, { key: 'inbox', lines: [] }, { key: 'library-archive', lines: [] }, { key: 'library-forms', lines: [] },
  { key: 'library-media', lines: [] }, { key: 'lists-catalogues', lines: [] }, { key: 'log-activity-report', lines: [] },
  { key: 'log-deployments', lines: [] }, { key: 'log-job-runs', lines: [] }, { key: 'log-online-sessions', lines: [] },
  { key: 'mail-outbox', lines: [] }, { key: 'master-diffs', lines: [] }, { key: 'master-runs', lines: [] },
  { key: 'matrix-coverage', lines: [] }, { key: 'messages', lines: [] }, { key: 'number-sequences', lines: [] },
  { key: 'online-now', lines: [] }, { key: 'outbound-log', lines: [] }, { key: 'recycle-bin', lines: [] }, { key: 'security-log', lines: [] },
  { key: 'site', lines: [] }, { key: 'site-activity', lines: [] }, { key: 'site-dismantle', lines: [] }, { key: 'site-dispatch', lines: [] },
  { key: 'site-master-sources', lines: [] }, { key: 'site-scope-tasks', lines: [] }, { key: 'site-tasks', lines: [] },
  { key: 'sla-tasks', lines: [] }, { key: 'online-sessions', lines: [] }, { key: 'company-document-types', lines: [] }, { key: 'task-source-rules', lines: [] }, { key: 'kanban-wip', lines: [] }, { key: 'goals-settings', lines: [] }, { key: 'alert-rules', lines: [] }, { key: 'company-onboarding-items', lines: [] }, { key: 'dlp-versions', lines: [] }, { key: 'weight-set-versions', lines: [] }, { key: 'stream-columns', lines: [] }, { key: 'item-columns', lines: [] }, { key: 'manual-items', lines: [] }, { key: 'custom-registers', lines: [] }, { key: 'issue-task-map', lines: [] }, { key: 'form-templates', lines: [] }, { key: 'companies-onboarding', lines: [] }, { key: 'studio-columns', lines: [] }, { key: 'warehouse-reorder', lines: [] }, { key: 'warehouse-rma', lines: [] }, { key: 'template-mapping-fields', lines: [] }, { key: 'template-mapping-aliases', lines: [] }, { key: 'master-import-diffs', lines: [] }, { key: 'master-import-outcome', lines: [] }, { key: 'structure-templates', lines: [] }, { key: 'structure-items', lines: [] }, { key: 'structure-proposals', lines: [] }, { key: 'workflow-migration-preview', lines: [] }, { key: 'workflow-migration-log', lines: [] }, { key: 'dashboard-thresholds', lines: [] }, { key: 'site-master-columns', lines: [] }, { key: 'document-library', lines: [] }, { key: 'lists', lines: [] }, { key: 'as-built-items', lines: [] }, { key: 'master-import-runs', lines: [] }, { key: 'import-batches', lines: [] }, { key: 'departments', lines: [] }, { key: 'activity-report', lines: [] }, { key: 'team-scope-mismatch', lines: [] }, { key: 'sequence-versions', lines: [] }, { key: 'gecol-hlc-procurement', lines: [] }, { key: 'state-durations', lines: [] }, { key: 'system-log', lines: [] }, { key: 'tasks-board', lines: [] },
  { key: 'templates-batches', lines: [] }, { key: 'templates-catalogue', lines: [] }, { key: 'time-report', lines: [] },
  { key: 'tmap-aliases-region', lines: [] }, { key: 'tmap-aliases-role', lines: [] }, { key: 'tmap-fields', lines: [] },
  { key: 'users', lines: [] }, { key: 'warehouse', lines: [] }, { key: 'warehouse-dispatch', lines: [] },
  { key: 'warehouse-items', lines: [] }, { key: 'warehouse-movements', lines: [] }, { key: 'warehouse-stock', lines: [] },
  { key: 'wh-reorder', lines: [] }, { key: 'wh-rma', lines: [] }, { key: 'workload', lines: [] },
  { key: 'dashboard-scorecard', lines: [] }, { key: 'audit-diff', lines: [] },
  { key: 'register-state', lines: [] }, { key: 'register-links', lines: [] }, { key: 'notif-matrix', lines: [] },
  { key: 'cal-holidays', lines: [] }, { key: 'dash-ps-detail', lines: [] }, { key: 'dq-site_required_empty', lines: [] }, { key: 'dq-dates_out_of_order', lines: [] }, { key: 'dq-site_without_contractor', lines: [] }, { key: 'dq-orphan_ids', lines: [] }, { key: 'dq-missing_photos', lines: [] },
];

type Cards = { off?: string[]; lines?: Record<string, string[]> };

/**
 * Settings > Screens > Interface: per screen, whether a phone shows cards (off keeps the full table) and which two column ids are the key lines of
 * a card. Empty lines means the screen's own defaults. Presentation only.
 */
export function CardModesEditor({ value, onChange, disabled }: { value: Cards; onChange: (next: Cards) => void; disabled?: boolean }) {
  const { t } = useTranslation();
  const off = value.off ?? [];
  const lines = value.lines ?? {};
  const setOff = (key: string, on: boolean) => onChange({ ...value, off: on ? [...off.filter((k) => k !== key), key] : off.filter((k) => k !== key) });
  const setLine = (key: string, idx: number, text: string) => {
    const cur = [...(lines[key] ?? [])];
    cur[idx] = text.trim();
    const next = cur.filter((x) => x).slice(0, 2);
    const out = { ...lines };
    if (next.length) out[key] = next; else delete out[key];
    onChange({ ...value, lines: out });
  };
  return (
    <fieldset className="border-0 p-0" disabled={disabled} data-testid="ui-cards">
      <legend className="text-sm font-semibold">{t('ui.cards')}</legend>
      <p className="text-xs text-mute">{t('ui.cards_hint')}</p>
      <div className="mt-1 space-y-1">
        {CARD_SCREENS.map((s) => (
          <div key={s.key} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`ui-cards-${s.key}`}>
            <span className="w-32 font-medium">{s.key}</span>
            <label className="flex items-center gap-1">
              <input type="checkbox" data-testid={`ui-cards-off-${s.key}`} checked={off.includes(s.key)} onChange={(e) => setOff(s.key, e.target.checked)} />
              {t('ui.cards_off')}
            </label>
            {[0, 1].map((i) => (
              <input key={i} className="input w-32 font-normal" aria-label={t('ui.cards_line', { n: i + 1 })} placeholder={s.lines[i] ?? t('ui.cards_line', { n: i + 1 })} data-testid={`ui-cards-line-${s.key}-${i}`}
                defaultValue={lines[s.key]?.[i] ?? ''} onBlur={(e) => setLine(s.key, i, e.target.value)} />
            ))}
          </div>
        ))}
      </div>
    </fieldset>
  );
}
