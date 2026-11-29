import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useMatrixCoverage } from '@/api/sites';
import { NoGrantsBadge } from '@/components/NoGrantsBadge';
import { QueryFallback } from '@/components/States';
import { StandardTable, type StdCol } from '@/components/StandardTable';

const TONE: Record<string, string> = { ok: 'text-ok', empty: 'text-bad font-semibold', no_active_holder: 'text-warn font-semibold' };

/**
 * Settings > Workflow > Matrix coverage (contract 0.15.94). Read only: the cells of the Responsibility Matrix that nobody can act on,
 * per row, region and level. Filters: gaps only, region, module. The screen has no button that changes data; the link opens the Matrix.
 */
export function MatrixCoverageScreen() {
  const { t, i18n } = useTranslation();
  const q = useMatrixCoverage();
  const [gapsOnly, setGapsOnly] = useState(true);
  const [region, setRegion] = useState('');
  const [mod, setMod] = useState('');
  const d = q.data;
  if (!d) return <section className="card p-4" data-testid="page-matrix-coverage"><QueryFallback queries={[q]} testid="mc-loading" /></section>;
  const ar = i18n.language.startsWith('ar');
  const modules = [...new Set(d.rows.map((r) => r.module))].sort();
  const regionName = (id: number) => { const r = d.regions.find((x) => x.id === id); return r ? (ar && r.name_ar ? r.name_ar : r.name_en) : String(id); };
  const rows = d.rows.filter((r) => !mod || r.module === mod).map((r) => ({
    ...r, cells: r.cells.filter((c) => (!region || String(c.region_id) === region) && (!gapsOnly || c.status !== 'ok')),
  })).filter((r) => r.cells.length > 0);
  type Flat = { id: string; r: (typeof rows)[number]; c: (typeof rows)[number]['cells'][number] };
  const flat: Flat[] = rows.flatMap((r) => r.cells.map((c) => ({ id: `${r.kind}:${r.code}:${c.region_id}:${c.level_code}`, r, c })));
  const cols: StdCol<Flat>[] = [
    { id: 'row', label: t('matrixCoverage.row'), w: 260, card: 'title', cell: (x) => `${x.r.code} · ${ar && x.r.name_ar ? x.r.name_ar : x.r.name_en}`, text: (x) => `${x.r.code} ${x.r.name_en}` },
    { id: 'region', label: t('matrixCoverage.region'), w: 160, groupable: true, cell: (x) => regionName(x.c.region_id), text: (x) => regionName(x.c.region_id) },
    { id: 'level', label: 'L', w: 70, groupable: true, cell: (x) => x.c.level_code, text: (x) => x.c.level_code },
    { id: 'source', label: '', w: 130, cell: (x) => <span className="text-mute">{t(`matrixCoverage.source_${x.c.source}`)}</span>, text: (x) => t(`matrixCoverage.source_${x.c.source}`) },
    { id: 'assignees', label: t('matrixCoverage.assignees'), w: 100, num: (x) => x.c.assignees, cell: (x) => <span className="tabular-nums">{x.c.assignees}</span>, text: (x) => String(x.c.assignees) },
    { id: 'holders', label: t('matrixCoverage.holders'), w: 100, num: (x) => x.c.holders, cell: (x) => <span className="tabular-nums">{x.c.holders}</span>, text: (x) => String(x.c.holders) },
    { id: 'status', label: t('matrixCoverage.status', { defaultValue: '' }), w: 120, card: 'status', groupable: true, cell: (x) => <span className={TONE[x.c.status]}>{t(`matrixCoverage.${x.c.status}`)}</span>, text: (x) => t(`matrixCoverage.${x.c.status}`) },
  ];
  return (
    <section className="card space-y-3 p-4" data-testid="page-matrix-coverage">
      <h2 className="font-bold">{t('matrixCoverage.title')}</h2>
      <p className="text-sm text-mute">{t('matrixCoverage.note')}</p>
      <p className="text-xs text-mute">{t('matrixCoverage.as_of')}: {new Date(d.as_of).toLocaleString()} · {t('matrixCoverage.version')}: {d.workflow_version}</p>
      <NoGrantsBadge modules={d.modules_without_grants} />
      <p className="text-sm" data-testid="mc-summary">{t('matrixCoverage.summary', { ok: d.summary.ok, empty: d.summary.empty, nobody: d.summary.no_active_holder, cells: d.summary.cells })}</p>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-1"><input type="checkbox" checked={gapsOnly} onChange={(e) => setGapsOnly(e.target.checked)} data-testid="mc-gaps-only" />{t('matrixCoverage.gaps_only')}</label>
        <label className="flex items-center gap-1">{t('matrixCoverage.region')}
          <select className="input" value={region} onChange={(e) => setRegion(e.target.value)} data-testid="mc-region"><option value="">{t('matrixCoverage.all')}</option>{d.regions.map((r) => <option key={r.id} value={r.id}>{regionName(r.id)}</option>)}</select>
        </label>
        <label className="flex items-center gap-1">{t('matrixCoverage.module')}
          <select className="input" value={mod} onChange={(e) => setMod(e.target.value)} data-testid="mc-module"><option value="">{t('matrixCoverage.all')}</option>{modules.map((m) => <option key={m} value={m}>{m}</option>)}</select>
        </label>
        <Link className="link ms-auto" to="/admin/matrix" data-testid="mc-open-matrix">{t('matrixCoverage.open_matrix')}</Link>
      </div>
      {rows.length === 0 ? <p className="text-sm text-mute" data-testid="mc-none">{t('matrixCoverage.none')}</p> : (
        <div data-testid="mc-table"><StandardTable screen="matrix-coverage" testid="mc-tbl" cols={cols} rows={flat} rowId={(x) => x.id} rowTestId={(x) => `mc-row-${x.r.code}-${x.c.region_id}-${x.c.level_code}`} noun="items" empty={t('matrixCoverage.none')} exportName="matrix-coverage" /></div>
      )}
    </section>
  );
}
