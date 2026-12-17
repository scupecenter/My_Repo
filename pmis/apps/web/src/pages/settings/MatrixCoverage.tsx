import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useMatrixCoverage } from '@/api/sites';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '@/api/client';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { NoGrantsBadge } from '@/components/NoGrantsBadge';
import { QueryFallback } from '@/components/States';
import { Switch } from '@/components/ui';

const TONE: Record<string, string> = { ok: 'text-ok', empty: 'text-bad font-semibold', no_active_holder: 'text-warn font-semibold' };

/**
 * Settings > Workflow > Matrix coverage (contract 0.15.94). Read only: the cells of the Responsibility Matrix that nobody can act on,
 * per row, region and level. Filters: gaps only, region, module. The screen has no button that changes data; the link opens the Matrix.
 */
interface GateState { gate: { enabled: boolean; min_percent: number; block_publish: boolean; passing: boolean };
  summary: { cells: number; ok: number; empty: number; no_active_holder: number; coverage_percent: number }; can_edit: boolean }

/** The coverage gate settings (off by default): warn below a percent, optionally block publishing. Simple, bilingual. */
function CoverageGatePanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['matrix-coverage-gate'], queryFn: () => api.get<GateState>('/matrix/coverage-gate') });
  const save = useMutation<GateState, ApiError, { enabled: boolean; min_percent: number; block_publish: boolean; reason: string }>({
    mutationFn: (body) => api.put('/matrix/coverage-gate', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['matrix-coverage-gate'] }); void qc.invalidateQueries({ queryKey: ['matrixCoverage'] }); },
  });
  const [draft, setDraft] = useState<{ enabled: boolean; min_percent: number; block_publish: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return null;
  const v = draft ?? { enabled: q.data.gate.enabled, min_percent: q.data.gate.min_percent, block_publish: q.data.gate.block_publish };
  const ro = !q.data.can_edit;
  return (
    <div className="space-y-2 rounded border border-line p-3" data-testid="mc-gate">
      <h3 className="font-semibold">{t('matrixCoverage.gate_title')}</h3>
      <p className="text-sm text-mute">{t('matrixCoverage.gate_note')}</p>
      <p className="text-sm" data-testid="mc-gate-status">
        {t('matrixCoverage.gate_coverage', { percent: q.data.summary.coverage_percent, empty: q.data.summary.empty })}{' '}
        <span className={q.data.gate.passing ? 'font-semibold text-ok' : 'font-semibold text-bad'}>
          {t(q.data.gate.passing ? 'matrixCoverage.gate_passing' : 'matrixCoverage.gate_failing')}</span>
      </p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={ro} data-testid="mc-gate-enabled" checked={v.enabled}
          onChange={(e) => setDraft({ ...v, enabled: e.target.checked })} />{t('matrixCoverage.gate_enabled')}</label>
      <label className="block text-sm">{t('matrixCoverage.gate_min')}
        <input type="number" min={0} max={100} className="input mt-1 w-32" disabled={ro} data-testid="mc-gate-min"
          value={v.min_percent} onChange={(e) => setDraft({ ...v, min_percent: Number(e.target.value) })} /></label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={ro} data-testid="mc-gate-block" checked={v.block_publish}
          onChange={(e) => setDraft({ ...v, block_publish: e.target.checked })} />{t('matrixCoverage.gate_block')}</label>
      {!ro && (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="mc-gate-save" disabled={!draft} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" disabled={!draft} onClick={() => setDraft(null)}>{t('common.cancel')}</button>
        </div>)}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="mc-gate-dialog" title={t('matrixCoverage.gate_title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />
      )}
    </div>
  );
}

export function MatrixCoverageScreen() {
  const { t, i18n } = useTranslation();
  const q = useMatrixCoverage();
  const [gapsOnly, setGapsOnly] = useState(true);
  const [region, setRegion] = useState('');
  const [mod, setMod] = useState('');
  const d = q.data;
  if (!d) return <section className="card p-4" data-testid="page-matrix-coverage"><QueryFallback queries={[q]} testid="mc-loading" /></section>;
  const ar = i18n.language.startsWith('ar');
  const modules = [...new Set(d.rows.map((r) => r.module))].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
  const regionName = (id: number) => { const r = d.regions.find((x) => x.id === id); return r ? (ar && r.name_ar ? r.name_ar : r.name_en) : String(id); };
  const rows = d.rows.filter((r) => !mod || r.module === mod).map((r) => ({
    ...r, cells: r.cells.filter((c) => (!region || String(c.region_id) === region) && (!gapsOnly || c.status !== 'ok')),
  })).filter((r) => r.cells.length > 0);
  return (
    <section className="card space-y-3 p-4" data-testid="page-matrix-coverage">
      <h2 className="font-bold">{t('matrixCoverage.title')}</h2>
      <p className="text-sm text-mute">{t('matrixCoverage.note')}</p>
      <p className="text-xs text-mute">{t('matrixCoverage.as_of')}: {new Date(d.as_of).toLocaleString()} · {t('matrixCoverage.version')}: {d.workflow_version}</p>
      <NoGrantsBadge modules={d.modules_without_grants} />
      <CoverageGatePanel />
      <p className="text-sm" data-testid="mc-summary">{t('matrixCoverage.summary', { ok: d.summary.ok, empty: d.summary.empty, nobody: d.summary.no_active_holder, cells: d.summary.cells })}</p>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Switch label={t('matrixCoverage.gaps_only')} checked={gapsOnly} onChange={(e) => setGapsOnly(e.target.checked)} data-testid="mc-gaps-only" />
        <label className="flex items-center gap-1">{t('matrixCoverage.region')}
          <select className="input" value={region} onChange={(e) => setRegion(e.target.value)} data-testid="mc-region"><option value="">{t('matrixCoverage.all')}</option>{d.regions.map((r) => <option key={r.id} value={r.id}>{regionName(r.id)}</option>)}</select>
        </label>
        <label className="flex items-center gap-1">{t('matrixCoverage.module')}
          <select className="input" value={mod} onChange={(e) => setMod(e.target.value)} data-testid="mc-module"><option value="">{t('matrixCoverage.all')}</option>{modules.map((m) => <option key={m} value={m}>{m}</option>)}</select>
        </label>
        <Link className="link ms-auto" to="/admin/matrix" data-testid="mc-open-matrix">{t('matrixCoverage.open_matrix')}</Link>
      </div>
      {rows.length === 0 ? <p className="text-sm text-mute" data-testid="mc-none">{t('matrixCoverage.none')}</p> : (
        <table className="w-full text-sm" data-testid="mc-table">
          <thead><tr className="text-mute"><th className="text-start">{t('matrixCoverage.row')}</th><th className="text-start">{t('matrixCoverage.region')}</th><th className="text-start">L</th><th /><th className="text-end">{t('matrixCoverage.assignees')}</th><th className="text-end">{t('matrixCoverage.holders')}</th><th className="text-start" /></tr></thead>
          <tbody>
            {rows.flatMap((r) => r.cells.map((c) => (
              <tr key={`${r.kind}:${r.code}:${c.region_id}:${c.level_code}`} data-testid={`mc-row-${r.code}-${c.region_id}-${c.level_code}`}>
                <td>{r.code} · {ar && r.name_ar ? r.name_ar : r.name_en}</td><td>{regionName(c.region_id)}</td><td>{c.level_code}</td>
                <td className="text-mute">{t(`matrixCoverage.source_${c.source}`)}</td>
                <td className="text-end tabular-nums">{c.assignees}</td><td className="text-end tabular-nums">{c.holders}</td>
                <td className={TONE[c.status]}>{t(`matrixCoverage.${c.status}`)}</td>
              </tr>
            )))}
          </tbody>
        </table>
      )}
    </section>
  );
}
