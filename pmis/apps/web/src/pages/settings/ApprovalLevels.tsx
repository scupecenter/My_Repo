import { Layers } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useLevelOverview, type LevelOverviewRow } from '@/api/levels';
import { QueryFallback } from '@/components/States';
import { LevelsTools } from './LevelsTools';

/**
 * Settings > Workflow > Approval levels (FR-7 phase 1, contract 0.15.1172). The table is read only: the two fixed levels and, for the workflow tasks and each register, how many
 * Responsibility Matrix cells use each rule. The table changes nothing; the tools under it (switch, rule edit, who can act) are in LevelsTools.tsx and call the existing doors.
 */
function Counts({ c, testid }: { c: { any_one: number; all_members: number }; testid: string }) {
  const { t } = useTranslation();
  return (
    <span data-testid={testid}>
      {t('levelsOv.any_one')}: <b>{c.any_one}</b> · {t('levelsOv.all_members')}: <b>{c.all_members}</b>
    </span>
  );
}

export function ApprovalLevelsScreen() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const q = useLevelOverview();
  if (!q.data) return <QueryFallback queries={[q]} testid="levels-loading" />;
  const d = q.data;
  const row = (r: LevelOverviewRow, key: string, name: string, extra?: string) => (
    <tr key={key} className="border-t border-line" data-testid={`levels-row-${key}`}>
      <td className="p-2 font-semibold">{name}{extra && <span className="ms-2 text-xs text-mute">{extra}</span>}</td>
      <td className="p-2"><Counts c={r.entry} testid={`levels-entry-${key}`} /></td>
      <td className="p-2"><Counts c={r.approve} testid={`levels-approve-${key}`} /></td>
    </tr>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="page-approval-levels">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Layers size={16} aria-hidden />{t('levelsOv.title')}</h2>
        <p className="text-sm text-mute">{t('levelsOv.note', { n: d.fixed_levels })}</p>
      </div>
      <ol className="flex flex-wrap gap-2" data-testid="levels-list">
        {d.levels.map((l) => (
          <li key={l.level} className="chip bg-card2" data-testid={`levels-level-${l.level}`}>L{l.level} · {ar ? l.label_ar : l.label_en}</li>
        ))}
      </ol>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="levels-table">
          <thead className="text-mute"><tr>
            <th className="p-2 text-start">{t('levelsOv.kind')}</th><th className="p-2 text-start">{t('levelsOv.entry')}</th><th className="p-2 text-start">{t('levelsOv.approve')}</th>
          </tr></thead>
          <tbody>
            {row(d.tasks, 'task', t('levelsOv.tasks'), t('levelsOv.task_rows', { n: d.tasks.rows ?? 0 }))}
            {d.registers.map((r) => row(r, `reg-${r.register_key}`, (ar && r.name_ar) || r.name_en || r.register_key || '', r.enabled === false ? t('levelsOv.disabled') : undefined))}
          </tbody>
        </table>
      </div>
      <p className="text-sm"><Link className="underline" to="/admin/matrix" data-testid="levels-matrix-link">{t('levelsOv.edit_in_matrix')}</Link></p>
      <LevelsTools />
    </section>
  );
}
