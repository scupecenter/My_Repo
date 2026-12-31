import { FlaskConical, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSites } from '@/api/sites';
import { useUiFeatures } from '@/api/uiFeatures';
import {
  useHidePmoWbsDependency, useHidePmoWbsNode, usePmoWbsCpm, usePmoWbsLevel, usePmoWbsSimulate, usePmoWbsTree,
  useSavePmoWbsDependency, useSavePmoWbsNode,
  type PmoWbsAdjustment, type PmoWbsCpm, type PmoWbsLevel, type PmoWbsNode, type PmoWbsSimulateResult,
} from '@/api/pmoWbs';
import { errText } from './FormDialog';
import { StandardTable } from './StandardTable';
import { PmoWbsStructures } from './PmoWbsStructures';
import { WbsTemplateApply } from './WbsTemplateApply';
import { EmptyState, ErrorState, LoadingSkeleton } from './States';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

const days = (n: number | null | undefined) => (n === null || n === undefined ? '-' : n > 0 ? `+${n}` : String(n));
type Kind = PmoWbsAdjustment['kind'];

/**
 * PMO-06: the hierarchical WBS with what-if and resource-levelled scheduling. The tree of work packages of one site with its dependencies, the critical
 * path against the approved baseline, a simulation that never writes the plan, and a level preview whose moves are suggestions only. Hidden while the
 * switch (Settings > Screens > Interface) is off.
 */
export function PmoWbsPanel({ region }: { region: string }) {
  const enabled = useUiFeatures().pmo_wbs?.enabled === true;
  if (!enabled) return null;
  return <PmoWbsBody region={region} />;
}

function PmoWbsBody({ region }: { region: string }) {
  const { t } = useTranslation();
  const [siteQ, setSiteQ] = useState('');
  const [siteId, setSiteId] = useState('');
  const [editing, setEditing] = useState<PmoWbsNode | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [parent, setParent] = useState('');
  const [milestone, setMilestone] = useState('');
  const [start, setStart] = useState('');
  const [duration, setDuration] = useState('5');
  const [effort, setEffort] = useState('0');
  const [skill, setSkill] = useState('');
  const [status, setStatus] = useState('planned');
  const [formErr, setFormErr] = useState('');
  const [depFrom, setDepFrom] = useState('');
  const [depTo, setDepTo] = useState('');
  const [depKind, setDepKind] = useState('FS');
  const [depLag, setDepLag] = useState('0');
  const [kind, setKind] = useState<Kind>('supply_delay');
  const [amount, setAmount] = useState('5');
  const [fromNode, setFromNode] = useState('');
  const [list, setList] = useState<PmoWbsAdjustment[]>([]);
  const [sim, setSim] = useState<PmoWbsSimulateResult | null>(null);
  const [levelResult, setLevelResult] = useState<PmoWbsLevel | null>(null);
  const [simErr, setSimErr] = useState('');

  const sites = useSites({ q: siteQ, region_id: region, scenario: '', overall_status: '', stage_code: '' }, siteQ.trim().length >= 2);
  const siteItems = (sites.data?.pages ?? []).flatMap((p) => p.items).slice(0, 20);
  const tree = usePmoWbsTree(siteId);
  const cpm = usePmoWbsCpm(siteId);
  const saveNode = useSavePmoWbsNode(siteId);
  const hideNode = useHidePmoWbsNode(siteId);
  const saveDep = useSavePmoWbsDependency(siteId);
  const hideDep = useHidePmoWbsDependency(siteId);
  const simulate = usePmoWbsSimulate(siteId);
  const level = usePmoWbsLevel(siteId);
  const nodes = tree.data?.nodes ?? [];
  const deps = tree.data?.dependencies ?? [];
  const canWrite = tree.data?.can_write === true;
  // Decision 11: the node edit form is an inline draft; leaving with an unsaved edit asks first (Save runs the same form save).
  useUnsavedGuard({ scope: 'inline', dirty: () => editing !== null, label: t('pmo_wbs.title'), onSave: () => { saveNodeForm(); return 'stay'; } });
  const pickSite = (id: string) => { setSiteId(id); setSim(null); setLevelResult(null); setEditing(null); setFormErr(''); };

  const startEdit = (n: PmoWbsNode) => {
    setEditing(n); setCode(n.code); setName(n.name); setParent(n.parent_id ?? ''); setMilestone(n.milestone_code ?? '');
    setStart(n.planned_start ?? ''); setDuration(String(n.duration_days)); setEffort(String(n.effort_days)); setSkill(n.skill_code ?? ''); setStatus(n.status);
  };
  const resetNodeForm = () => { setEditing(null); setCode(''); setName(''); setParent(''); setMilestone(''); setStart(''); setDuration('5'); setEffort('0'); setSkill(''); setStatus('planned'); setFormErr(''); };
  const saveNodeForm = () => {
    const dur = Number(duration);
    if (!code.trim() || !name.trim()) { setFormErr(t('pmo_wbs.err_name')); return; }
    if (!Number.isInteger(dur) || dur < 1 || dur > 3650) { setFormErr(t('pmo_wbs.err_duration')); return; }
    const eff = Number(effort);
    if (!Number.isInteger(eff) || eff < 0 || eff > 36500) { setFormErr(t('pmo_wbs.err_effort')); return; }
    setFormErr('');
    saveNode.mutate({
      ...(editing ? { id: editing.id } : {}),
      body: {
        parent_id: parent || null, code: code.trim(), name: name.trim(), milestone_code: milestone.trim() || null,
        planned_start: start || null, duration_days: dur, effort_days: eff, skill_code: skill.trim() || null,
        status: status as PmoWbsNode['status'], ...(editing ? { version: editing.version } : {}),
      },
    }, { onSuccess: resetNodeForm });
  };
  const saveDepForm = () => {
    const lag = Number(depLag);
    if (!depFrom || !depTo) { setFormErr(t('pmo_wbs.err_dep')); return; }
    if (!Number.isInteger(lag) || lag < -365 || lag > 365) { setFormErr(t('pmo_wbs.err_lag')); return; }
    setFormErr('');
    saveDep.mutate({ from_node_id: depFrom, to_node_id: depTo, kind: depKind as 'FS' | 'SS' | 'FF' | 'SF', lag_days: lag });
  };
  const describe = (a: PmoWbsAdjustment) => {
    if (a.kind === 'supply_delay') return t('pmo_wbs.adj_supply', { days: a.days ?? 0, from: a.from_node ?? t('pmo_wbs.from_start') });
    if (a.kind === 'shift') {
      const n = nodes.find((x) => x.id === a.node_id);
      return t('pmo_wbs.adj_shift', { days: days(a.days), code: n?.code ?? '' });
    }
    return t('pmo_wbs.adj_crew', { pct: a.crews_pct ?? 0, skill: a.skill_code ?? t('pmo_wbs.all_skills') });
  };
  const add = () => {
    const n = Number(amount);
    if (!Number.isInteger(n)) { setSimErr(t('pmo_wbs.err_number')); return; }
    let a: PmoWbsAdjustment;
    if (kind === 'supply_delay') {
      if (n < 1 || n > 365) { setSimErr(t('pmo_wbs.err_days')); return; }
      a = { kind, days: n, ...(fromNode ? { from_node: fromNode } : {}) };
    } else if (kind === 'shift') {
      if (n === 0 || n < -365 || n > 365) { setSimErr(t('pmo_wbs.err_shift')); return; }
      if (!siteId) { setSimErr(t('pmo_wbs.err_node')); return; }
      const target = nodes.find((x) => x.code === fromNode);
      if (!target) { setSimErr(t('pmo_wbs.err_node')); return; }
      a = { kind, days: n, node_id: target.id };
    } else {
      if (n < 1 || n > 100) { setSimErr(t('pmo_wbs.err_pct')); return; }
      a = { kind, crews_pct: n, ...(skill.trim() ? { skill_code: skill.trim() } : {}) };
    }
    if (list.length >= 20) { setSimErr(t('pmo_wbs.err_max')); return; }
    setSimErr(''); setList([...list, a]); setSim(null);
  };
  const runSim = () => simulate.mutate({ adjustments: list }, { onSuccess: setSim });
  const runLevel = () => level.mutate({}, { onSuccess: setLevelResult });
  const tone = (n: number | null | undefined) => (n === null || n === undefined || n === 0 ? '' : n > 0 ? 'text-lateInk' : 'text-doneInk');

  return (
    <section className="card space-y-4 p-3 sm:p-4" data-testid="pmo-wbs" aria-label={t('pmo_wbs.title')}>
      <header className="flex items-start gap-2">
        <FlaskConical size={18} className="mt-1 shrink-0" aria-hidden />
        <div>
          <h2 className="font-semibold">{t('pmo_wbs.title')}</h2>
          <p className="text-xs text-mute">{t('pmo_wbs.subtitle')}</p>
        </div>
      </header>

      <label className="block text-sm">{t('pmo_wbs.site')}
        <input className="input mt-1 w-full" data-testid="pmo-wbs-site-q" value={siteQ} placeholder={t('pmo_wbs.site_search')} onChange={(e) => { setSiteQ(e.target.value); setSiteId(''); }} />
        {siteItems.length > 0 && siteId === '' && (
          <Select className="input mt-1 w-full" data-testid="pmo-wbs-site" size={Math.min(5, siteItems.length + 1)} value={siteId} onChange={(e) => { pickSite(e.target.value); const s = siteItems.find((x) => x.id === e.target.value); if (s) setSiteQ(s.site_code); }}>
            <option value="">{t('pmo_wbs.pick')}</option>
            {siteItems.map((s) => <option key={s.id} value={s.id}>{s.site_code}</option>)}
          </Select>
        )}
      </label>

      <WbsTemplateApply siteId={siteId} />
      {!siteId && <EmptyState title={t('pmo_wbs.no_site')} />}
      {siteId && tree.isLoading && <LoadingSkeleton rows={3} testid="pmo-wbs-loading" />}
      {siteId && tree.isError && <ErrorState onRetry={() => void tree.refetch()} />}
      {siteId && tree.data && (
        <div className="space-y-4">
          <StandardTable<PmoWbsNode> screen="pmo-wbs-tree" testid="pmo-wbs-tree" exportName="pmo-wbs-tree" empty={t('pmo_wbs.empty')}
            rows={nodes} rowId={(n) => n.id} rowTestId={(n) => `pmo-wbs-node-${n.code}`}
            cols={[
              { id: 'code', label: t('pmo_wbs.code'), w: 150, pinned: true, cell: (n) => <span style={{ paddingInlineStart: `${(n.level - 1) * 16}px` }}>{n.code}</span>, text: (n) => n.code },
              { id: 'name', label: t('pmo_wbs.name'), w: 230, cell: (n) => n.name, text: (n) => n.name },
              { id: 'start', label: t('pmo_wbs.start'), w: 120, cell: (n) => n.planned_start ?? '-', text: (n) => n.planned_start ?? '' },
              { id: 'finish', label: t('pmo_wbs.finish'), w: 120, cell: (n) => n.planned_finish ?? '-', text: (n) => n.planned_finish ?? '' },
              { id: 'duration', label: t('pmo_wbs.duration'), w: 130, cell: (n) => n.duration_days, text: (n) => String(n.duration_days) },
              { id: 'effort', label: t('pmo_wbs.effort'), w: 130, cell: (n) => n.effort_days, text: (n) => String(n.effort_days) },
              { id: 'skill', label: t('pmo_wbs.skill'), w: 120, cell: (n) => n.skill_code ?? '-', text: (n) => n.skill_code ?? '' },
              { id: 'status', label: t('pmo_wbs.status'), w: 120, cell: (n) => t(`pmo_wbs.status_${n.status}`), text: (n) => t(`pmo_wbs.status_${n.status}`) },
              { id: 'baseline', label: t('pmo_wbs.baseline_date'), w: 130, cell: (n) => n.baseline_date ?? '-', text: (n) => n.baseline_date ?? '' },
              ...(canWrite ? [{ id: 'actions', label: t('pmo_wbs.edit'), w: 150, action: true, text: () => '', cell: (n: PmoWbsNode) => (
                <span className="flex gap-1">
                  <button type="button" className="btn btn-ghost" data-testid={`pmo-wbs-edit-${n.code}`} onClick={() => startEdit(n)}>{t('pmo_wbs.edit')}</button>
                  <button type="button" className="btn btn-ghost" aria-label={t('pmo_wbs.hide')} data-testid={`pmo-wbs-hide-${n.code}`} disabled={hideNode.isPending} onClick={() => hideNode.mutate(n.id)}><Trash2 size={14} /></button>
                </span>) }] : []),
            ]} />

          {canWrite && (
            <fieldset className="space-y-2 rounded-lg border border-line p-2 sm:p-3">
              <legend className="px-1 text-sm font-semibold">{editing ? t('pmo_wbs.edit_node') : t('pmo_wbs.add_node')}</legend>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-sm">{t('pmo_wbs.code')}<input className="input mt-1 w-full" data-testid="pmo-wbs-code" value={code} maxLength={40} onChange={(e) => setCode(e.target.value)} /></label>
                <label className="text-sm">{t('pmo_wbs.name')}<input className="input mt-1 w-full" data-testid="pmo-wbs-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></label>
                <label className="text-sm">{t('pmo_wbs.parent')}
                  <Select className="input mt-1 w-full" data-testid="pmo-wbs-parent" value={parent} onChange={(e) => setParent(e.target.value)}>
                    <option value="">{t('pmo_wbs.no_parent')}</option>
                    {nodes.filter((n) => !editing || n.id !== editing.id).map((n) => <option key={n.id} value={n.id}>{n.code} · {n.name}</option>)}
                  </Select>
                </label>
                <label className="text-sm">{t('pmo_wbs.milestone')}<input className="input mt-1 w-full" data-testid="pmo-wbs-milestone" value={milestone} maxLength={60} onChange={(e) => setMilestone(e.target.value)} /></label>
                <label className="text-sm">{t('pmo_wbs.start')}<input type="date" className="input mt-1 w-full" data-testid="pmo-wbs-start" value={start} onChange={(e) => setStart(e.target.value)} /></label>
                <label className="text-sm">{t('pmo_wbs.duration')}<input className="input mt-1 w-full" inputMode="numeric" data-testid="pmo-wbs-duration" value={duration} onChange={(e) => setDuration(e.target.value)} /></label>
                <label className="text-sm">{t('pmo_wbs.effort')}<input className="input mt-1 w-full" inputMode="numeric" data-testid="pmo-wbs-effort" value={effort} onChange={(e) => setEffort(e.target.value)} /></label>
                <label className="text-sm">{t('pmo_wbs.skill')}<input className="input mt-1 w-full" data-testid="pmo-wbs-skill" value={skill} maxLength={30} onChange={(e) => setSkill(e.target.value)} /></label>
                <label className="text-sm">{t('pmo_wbs.status')}
                  <Select className="input mt-1 w-full" data-testid="pmo-wbs-status" value={status} onChange={(e) => setStatus(e.target.value)}>
                    {(['planned', 'active', 'done', 'on_hold'] as const).map((s) => <option key={s} value={s}>{t(`pmo_wbs.status_${s}`)}</option>)}
                  </Select>
                </label>
              </div>
              {formErr && <p role="alert" className="text-sm text-lateInk" data-testid="pmo-wbs-form-error">{formErr}</p>}
              {(saveNode.isError || hideNode.isError) && <p role="alert" className="text-sm text-lateInk" data-testid="pmo-wbs-error">{errText(saveNode.error ?? hideNode.error, t)}</p>}
              <div className="flex gap-2">
                <button type="button" className="btn btn-primary" data-testid="pmo-wbs-save" disabled={saveNode.isPending} onClick={saveNodeForm}><Plus size={14} />{editing ? t('pmo_wbs.save') : t('pmo_wbs.add_node')}</button>
                {editing && <button type="button" className="btn btn-ghost" data-testid="pmo-wbs-cancel" onClick={resetNodeForm}>{t('pmo_wbs.clear')}</button>}
              </div>
            </fieldset>
          )}

          {canWrite && nodes.length > 1 && (
            <fieldset className="space-y-2 rounded-lg border border-line p-2 sm:p-3">
              <legend className="px-1 text-sm font-semibold">{t('pmo_wbs.dependency')}</legend>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-sm">{t('pmo_wbs.from')}
                  <Select className="input mt-1 w-full" data-testid="pmo-wbs-dep-from" value={depFrom} onChange={(e) => setDepFrom(e.target.value)}>
                    <option value="">{t('pmo_wbs.pick')}</option>
                    {nodes.map((n) => <option key={n.id} value={n.id}>{n.code}</option>)}
                  </Select>
                </label>
                <label className="text-sm">{t('pmo_wbs.to')}
                  <Select className="input mt-1 w-full" data-testid="pmo-wbs-dep-to" value={depTo} onChange={(e) => setDepTo(e.target.value)}>
                    <option value="">{t('pmo_wbs.pick')}</option>
                    {nodes.map((n) => <option key={n.id} value={n.id}>{n.code}</option>)}
                  </Select>
                </label>
                <label className="text-sm">{t('pmo_wbs.kind')}
                  <Select className="input mt-1 w-full" data-testid="pmo-wbs-dep-kind" value={depKind} onChange={(e) => setDepKind(e.target.value)}>
                    {(['FS', 'SS', 'FF', 'SF'] as const).map((k) => <option key={k} value={k}>{k}</option>)}
                  </Select>
                </label>
                <label className="text-sm">{t('pmo_wbs.lag')}<input className="input mt-1 w-full" inputMode="numeric" data-testid="pmo-wbs-dep-lag" value={depLag} onChange={(e) => setDepLag(e.target.value)} /></label>
              </div>
              <button type="button" className="btn btn-ghost" data-testid="pmo-wbs-dep-add" disabled={saveDep.isPending} onClick={saveDepForm}><Plus size={14} />{t('pmo_wbs.add_dependency')}</button>
              {saveDep.isError && <p role="alert" className="text-sm text-lateInk" data-testid="pmo-wbs-dep-error">{errText(saveDep.error, t)}</p>}
              {deps.length > 0 && (
                <ul className="space-y-1">{deps.map((d) => {
                  const from = nodes.find((n) => n.id === d.from_node_id)?.code ?? '';
                  const to = nodes.find((n) => n.id === d.to_node_id)?.code ?? '';
                  return (
                    <li key={d.id} className="flex items-center gap-2 text-sm" data-testid={`pmo-wbs-dep-${d.id}`}>
                      <span>{from} {d.kind} {to} ({days(d.lag_days)})</span>
                      <button type="button" className="btn btn-ghost !p-1" aria-label={t('pmo_wbs.hide')} data-testid={`pmo-wbs-dep-hide-${d.id}`} disabled={hideDep.isPending} onClick={() => hideDep.mutate(d.id)}><Trash2 size={12} /></button>
                    </li>
                  );
                })}</ul>
              )}
            </fieldset>
          )}

          {cpm.data && (
            <div className="space-y-2" data-testid="pmo-wbs-cpm">
              <h3 className="text-sm font-semibold">{t('pmo_wbs.cpm')}</h3>
              <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
                <div className="rounded-lg border border-line p-2"><dt className="text-xs text-mute">{t('pmo_wbs.cpm_finish')}</dt><dd className="font-semibold" data-testid="pmo-wbs-finish">{cpm.data.finish ?? '-'}</dd></div>
                <div className="rounded-lg border border-line p-2"><dt className="text-xs text-mute">{t('pmo_wbs.baseline_finish')}</dt><dd className="font-semibold" data-testid="pmo-wbs-baseline-finish">{cpm.data.baseline_finish ?? '-'}</dd></div>
                <div className="rounded-lg border border-line p-2"><dt className="text-xs text-mute">{t('pmo_wbs.variance')}</dt><dd className={`font-semibold ${tone(cpm.data.variance_days)}`} data-testid="pmo-wbs-variance">{days(cpm.data.variance_days)}</dd></div>
                <div className="rounded-lg border border-line p-2"><dt className="text-xs text-mute">{t('pmo_wbs.critical_path')}</dt><dd className="font-semibold" data-testid="pmo-wbs-critical">{cpm.data.critical_path.join(' → ') || '-'}</dd></div>
              </dl>
              <StandardTable<PmoWbsCpm['nodes'][number]> screen="pmo-wbs-float" testid="pmo-wbs-float" exportName="pmo-wbs-float"
                rows={cpm.data.nodes} rowId={(n) => n.id} rowTestId={(n) => `pmo-wbs-cpm-${n.code}`}
                cols={[
                  { id: 'code', label: t('pmo_wbs.code'), w: 150, pinned: true, cell: (n) => n.code, text: (n) => n.code },
                  { id: 'start', label: t('pmo_wbs.start'), w: 120, cell: (n) => n.es ?? '-', text: (n) => n.es ?? '' },
                  { id: 'finish', label: t('pmo_wbs.finish'), w: 120, cell: (n) => n.ef ?? '-', text: (n) => n.ef ?? '' },
                  { id: 'float', label: t('pmo_wbs.float'), w: 110, cell: (n) => n.float_days ?? '-', text: (n) => String(n.float_days ?? '') },
                  { id: 'state', label: t('pmo_wbs.state'), w: 140, cell: (n) => t(`pmo_wbs.state_${n.state}`), text: (n) => t(`pmo_wbs.state_${n.state}`) },
                ]} />
            </div>
          )}

          <fieldset className="space-y-2 rounded-lg border border-line p-2 sm:p-3">
            <legend className="px-1 text-sm font-semibold">{t('pmo_wbs.simulate')}</legend>
            <div role="radiogroup" aria-label={t('pmo_wbs.kind')} className="flex flex-wrap gap-2">
              {(['supply_delay', 'shift', 'extra_crew'] as const).map((k) => (
                <button key={k} type="button" role="radio" aria-checked={kind === k} data-testid={`pmo-wbs-kind-${k}`} className={`btn ${kind === k ? 'btn-primary' : 'btn-ghost'}`} onClick={() => { setKind(k); setAmount(k === 'extra_crew' ? '20' : '5'); setSimErr(''); }}>{t(`pmo_wbs.kind_${k}`)}</button>
              ))}
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <label className="text-sm">{kind === 'extra_crew' ? t('pmo_wbs.pct') : t('pmo_wbs.days')}
                <input className="input mt-1 w-full" inputMode="numeric" data-testid="pmo-wbs-amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </label>
              {kind === 'supply_delay' && (
                <label className="text-sm">{t('pmo_wbs.from_node')}
                  <Select className="input mt-1 w-full" data-testid="pmo-wbs-from-node" value={fromNode} onChange={(e) => setFromNode(e.target.value)}>
                    <option value="">{t('pmo_wbs.from_start')}</option>
                    {nodes.map((n) => <option key={n.id} value={n.code}>{n.code}</option>)}
                  </Select>
                </label>
              )}
              {kind === 'shift' && (
                <label className="text-sm">{t('pmo_wbs.node')}
                  <Select className="input mt-1 w-full" data-testid="pmo-wbs-shift-node" value={fromNode} onChange={(e) => setFromNode(e.target.value)}>
                    <option value="">{t('pmo_wbs.pick')}</option>
                    {nodes.map((n) => <option key={n.id} value={n.code}>{n.code}</option>)}
                  </Select>
                </label>
              )}
              {kind === 'extra_crew' && (
                <label className="text-sm">{t('pmo_wbs.skill')}<input className="input mt-1 w-full" data-testid="pmo-wbs-crew-skill" value={skill} maxLength={30} onChange={(e) => setSkill(e.target.value)} /></label>
              )}
            </div>
            {simErr && <p role="alert" className="text-sm text-lateInk" data-testid="pmo-wbs-sim-error">{simErr}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-ghost" data-testid="pmo-wbs-add" onClick={add}><Plus size={14} />{t('pmo_wbs.add_button')}</button>
              <button type="button" className="btn btn-primary" data-testid="pmo-wbs-run" disabled={simulate.isPending || list.length === 0} onClick={runSim}><FlaskConical size={14} />{t('pmo_wbs.run')}</button>
              {list.length > 0 && <button type="button" className="btn btn-ghost" data-testid="pmo-wbs-clear" onClick={() => { setList([]); setSim(null); }}>{t('pmo_wbs.clear')}</button>}
            </div>
            {list.length > 0 && (
              <ul className="flex flex-wrap gap-2" data-testid="pmo-wbs-list">
                {list.map((a, i) => <li key={`${i}-${a.kind}`} className="rounded-full border border-line px-3 py-1 text-sm" data-testid={`pmo-wbs-adj-${i}`}>{i + 1}. {describe(a)}</li>)}
              </ul>
            )}
            {simulate.isError && <p role="alert" className="text-sm text-lateInk" data-testid="pmo-wbs-sim-run-error">{errText(simulate.error, t)}</p>}
            {sim && (
              <div className="space-y-2" data-testid="pmo-wbs-sim">
                <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
                  <div className="rounded-lg border border-line p-2"><dt className="text-xs text-mute">{t('pmo_wbs.cpm_finish')}</dt><dd className="font-semibold" data-testid="pmo-wbs-sim-cur">{sim.totals?.cur_finish ?? '-'}</dd></div>
                  <div className="rounded-lg border border-line p-2"><dt className="text-xs text-mute">{t('pmo_wbs.sim_finish')}</dt><dd className="font-semibold" data-testid="pmo-wbs-sim-finish">{sim.totals?.sim_finish ?? '-'}</dd></div>
                  <div className="rounded-lg border border-line p-2"><dt className="text-xs text-mute">{t('pmo_wbs.delta')}</dt><dd className={`text-lg font-bold ${tone(sim.totals?.delta_days)}`} data-testid="pmo-wbs-sim-delta">{days(sim.totals?.delta_days)}</dd></div>
                  <div className="rounded-lg border border-line p-2"><dt className="text-xs text-mute">{t('pmo_wbs.affected')}</dt><dd className="font-semibold" data-testid="pmo-wbs-sim-affected">{sim.totals?.affected ?? 0} / {sim.totals?.nodes ?? 0}</dd></div>
                </dl>
              </div>
            )}
          </fieldset>

          <fieldset className="space-y-2 rounded-lg border border-line p-2 sm:p-3">
            <legend className="px-1 text-sm font-semibold">{t('pmo_wbs.level')}</legend>
            <p className="text-xs text-mute">{t('pmo_wbs.suggestions_note')}</p>
            <button type="button" className="btn btn-primary" data-testid="pmo-wbs-level-run" disabled={level.isPending} onClick={runLevel}>{t('pmo_wbs.level_run')}</button>
            {level.isError && <p role="alert" className="text-sm text-lateInk" data-testid="pmo-wbs-level-error">{errText(level.error, t)}</p>}
            {levelResult && (
              <div className="space-y-2" data-testid="pmo-wbs-level">
                {levelResult.skills.map((s) => (
                  <div key={s.skill}>
                    <h4 className="text-sm font-semibold">{s.name_en} · {t('pmo_wbs.capacity')}: {s.capacity_days}</h4>
                    <StandardTable<NonNullable<PmoWbsLevel['skills'][number]['cells']>[number]> screen={`pmo-wbs-skill-${s.skill}`} testid={`pmo-wbs-skill-${s.skill}`} exportName={`pmo-wbs-skill-${s.skill}`}
                      rows={s.cells ?? []} rowId={(c) => c.week ?? ''}
                      cols={[
                        { id: 'week', label: t('pmo_wbs.week'), w: 140, pinned: true, cell: (c) => c.week ?? '-', text: (c) => c.week ?? '' },
                        { id: 'demand', label: t('pmo_wbs.demand'), w: 160, cell: (c) => c.demand_days ?? '-', text: (c) => String(c.demand_days ?? '') },
                        { id: 'state', label: t('pmo_wbs.state'), w: 150, cell: (c) => t(`pmo_wbs.cell_${c.status ?? 'none'}`), text: (c) => t(`pmo_wbs.cell_${c.status ?? 'none'}`) },
                      ]} />
                  </div>
                ))}
                {levelResult.moves.length > 0 && (
                  <StandardTable<PmoWbsLevel['moves'][number]> screen="pmo-wbs-moves" testid="pmo-wbs-moves" exportName="pmo-wbs-moves"
                    rows={levelResult.moves} rowId={(m) => m.node_id}
                    cols={[
                      { id: 'code', label: t('pmo_wbs.code'), w: 150, pinned: true, cell: (m) => m.code, text: (m) => m.code },
                      { id: 'from_week', label: t('pmo_wbs.from_week'), w: 120, cell: (m) => m.from_week, text: (m) => String(m.from_week) },
                      { id: 'to_week', label: t('pmo_wbs.to_week'), w: 120, cell: (m) => m.to_week, text: (m) => String(m.to_week) },
                      { id: 'days', label: t('pmo_wbs.days'), w: 100, cell: (m) => m.days, text: (m) => String(m.days) },
                    ]} />
                )}
              </div>
            )}
          </fieldset>

          <PmoWbsStructures siteId={siteId} nodes={nodes} canWrite={canWrite} />
        </div>
      )}
    </section>
  );
}
