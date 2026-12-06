import { Layers } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useLevelOverview, type LevelOverviewRow } from '@/api/levels';
import { QueryFallback } from '@/components/States';
import { StandardTable, type StdCol } from '@/components/StandardTable';

/**
 * Settings > Workflow > Approval levels (FR-7 phase 1, contract 0.15.1172). Read only: the two fixed levels and, for the workflow tasks and each register, how many
 * Responsibility Matrix cells use each rule. It changes nothing and does not decide who may approve; the rules are edited in the Responsibility Matrix.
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
  type LRow = { key: string; name: string; extra?: string; r: LevelOverviewRow };
  const rows: LRow[] = [
    { key: 'task', name: t('levelsOv.tasks'), extra: t('levelsOv.task_rows', { n: d.tasks.rows ?? 0 }), r: d.tasks },
    ...d.registers.map((r) => ({ key: `reg-${r.register_key}`, name: (ar && r.name_ar) || r.name_en || r.register_key || '', extra: r.enabled === false ? t('levelsOv.disabled') : undefined, r })),
  ];
  const countText = (c: { any_one: number; all_members: number }) => `${t('levelsOv.any_one')}: ${c.any_one} · ${t('levelsOv.all_members')}: ${c.all_members}`;
  const cols: StdCol<LRow>[] = [
    { id: 'kind', label: t('levelsOv.kind'), w: 280, cell: (x) => <span className="font-semibold">{x.name}{x.extra && <span className="ms-2 text-xs text-mute">{x.extra}</span>}</span>, text: (x) => x.name },
    { id: 'entry', label: t('levelsOv.entry'), w: 240, cell: (x) => <Counts c={x.r.entry} testid={`levels-entry-${x.key}`} />, text: (x) => countText(x.r.entry) },
    { id: 'approve', label: t('levelsOv.approve'), w: 240, cell: (x) => <Counts c={x.r.approve} testid={`levels-approve-${x.key}`} />, text: (x) => countText(x.r.approve) },
  ];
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
      <StandardTable<LRow> screen="settings-approval-levels" testid="levels" cols={cols} rows={rows} rowId={(x) => x.key} rowTestId={(x) => `levels-row-${x.key}`}
        exportName="approval-levels" noun="records" />
      <p className="text-sm"><Link className="underline" to="/admin/matrix" data-testid="levels-matrix-link">{t('levelsOv.edit_in_matrix')}</Link></p>
    </section>
  );
}
