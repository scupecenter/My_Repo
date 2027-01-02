import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useSaveWbsControlAccount, useSaveWbsNodeStructure, useSaveWbsStructureNode, useSaveWbsStructuresSettings,
  useWbsDictionary, useWbsStructures, useWbsStructuresSettings,
  type WbsStructuresSettings, type WbsWorkflowEntry,
} from '@/api/pmoWbs';
import { errText } from './FormDialog';
import { StandardTable } from './StandardTable';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { useNestedRowIds, useRowIds } from '@/lib/rowIds';
import { Select } from '@/components/ui/Select';

const LISTS = ['sequence', 'phases', 'gates', 'milestones', 'tasks'] as const;
const KINDS = ['obs', 'cbs', 'rbs', 'wps'] as const;
const NODE_KINDS = ['summary', 'phase', 'deliverable', 'work_package', 'control_account', 'milestone', 'task'] as const;
const EV_METHODS = ['percent_complete', 'zero_hundred', 'fifty_fifty', 'milestone_weighted', 'apportioned', 'level_of_effort'] as const;

/**
 * WBS structures (9921): the dictionary, coding, work packages, control accounts and OBS/CBS/RBS/WPS/RACI, with the
 * workflow sequence, phases, gates, milestones and tasks edited in ONE place (the settings lists below). Off by
 * default; the admin only chooses, activates and adds data.
 */
export function PmoWbsStructures({ siteId, nodes, canWrite }: {
  siteId: string; nodes: { id: string; code: string; name: string }[]; canWrite: boolean;
}) {
  const { t } = useTranslation();
  const settingsQ = useWbsStructuresSettings(siteId);
  const [edited, setEdited] = useState<WbsStructuresSettings | null>(null);
  const [reason, setReason] = useState('');
  const enabled = settingsQ.data?.settings.enabled === true;
  const structures = useWbsStructures(siteId, enabled);
  const dictionary = useWbsDictionary(siteId, enabled);
  const saveSettings = useSaveWbsStructuresSettings(siteId);
  const saveStructure = useSaveWbsStructureNode(siteId);
  const saveNodeStructure = useSaveWbsNodeStructure(siteId);
  const saveAccount = useSaveWbsControlAccount(siteId);
  // Decision 11: the structures settings draft is an inline edit; leaving with unsaved edits asks first.
  useUnsavedGuard({ scope: 'inline', dirty: () => edited !== null, label: t('pmo_wbs.structures_title'),
    onSave: () => {
      if (edited && reason.trim().length >= 3) {
        saveSettings.mutate({ settings: edited, reason: reason.trim(),
          ...(settingsQ.data?.version != null ? { version: settingsQ.data.version } : {}) },
          { onSuccess: (r) => setEdited(structuredClone(r.settings)) });
      }
      return 'stay';
    } });

  const [sKind, setSKind] = useState('obs');
  const [sCode, setSCode] = useState('');
  const [sNameEn, setSNameEn] = useState('');
  const [sNameAr, setSNameAr] = useState('');
  const [sParent, setSParent] = useState('');
  const [sOwner, setSOwner] = useState('');
  const [caCode, setCaCode] = useState('');
  const [caName, setCaName] = useState('');
  const [caNode, setCaNode] = useState('');
  const [caObs, setCaObs] = useState('');
  const [caCbs, setCaCbs] = useState('');
  const [caCam, setCaCam] = useState('');
  const [caBudget, setCaBudget] = useState('0');
  const [caCurrency, setCaCurrency] = useState('');
  const [caMethod, setCaMethod] = useState<string>('percent_complete');
  const [nodeId, setNodeId] = useState('');
  const [assign, setAssign] = useState<Record<string, string>>({ node_kind: 'work_package' });
  const [raci, setRaci] = useState<{ user_id: string; role: string }[]>([]);
  const raciIds = useRowIds(raci.length);
  const workflowIds = useNestedRowIds();

  // The draft is the saved settings until the admin edits it; every edit copies, never mutates the query data.
  const draft = edited ?? settingsQ.data?.settings ?? null;
  if (!settingsQ.data || !draft) return null;
  const set = (patch: Partial<WbsStructuresSettings>) => setEdited({ ...draft, ...patch });
  const setList = (lst: (typeof LISTS)[number], entries: WbsWorkflowEntry[]) =>
    set({ workflow: { ...draft.workflow, [lst]: entries } });
  const reasonOk = reason.trim().length >= 3;
  const structureOptions = (kind: string) => (structures.data?.structures ?? []).filter((x) => x.structure_kind === kind);
  const assignField = (key: string, label: string, options?: { value: string; label: string }[]) => (
    <label className="text-sm">{label}
      {options ? (
        <Select className="input mt-1 w-full" data-testid={`pmo-wbs-assign-${key}`} value={assign[key] ?? ''}
          onChange={(e) => setAssign({ ...assign, [key]: e.target.value })}>
          <option value="">{t('pmo_wbs.pick')}</option>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      ) : (
        <input className="input mt-1 w-full" data-testid={`pmo-wbs-assign-${key}`} value={assign[key] ?? ''}
          onChange={(e) => setAssign({ ...assign, [key]: e.target.value })} />
      )}
    </label>
  );
  const listOptions = (lst: (typeof LISTS)[number]) =>
    [...draft.workflow[lst]].sort((a, b) => a.order - b.order).map((e) => ({ value: e.code, label: `${e.code} · ${e.name_en}` }));

  return (
    <div className="space-y-4" data-testid="pmo-wbs-structures">
      <fieldset className="space-y-3 rounded-lg border border-line p-2 sm:p-3">
        <legend className="px-1 text-sm font-semibold">{t('pmo_wbs.structures_title')}</legend>
        <p className="text-xs text-mute">{t('pmo_wbs.structures_note')}</p>
        <div className="flex flex-wrap gap-4 text-sm">
          <label><input type="checkbox" data-testid="pmo-wbs-structures-enabled" checked={draft.enabled}
            onChange={(e) => set({ enabled: e.target.checked })} /> {t('pmo_wbs.structures_enabled')}</label>
          {(['require_dictionary', 'require_owner', 'require_raci_accountable', 'require_control_account'] as const).map((k) => (
            <label key={k}><input type="checkbox" data-testid={`pmo-wbs-${k}`} checked={draft[k]}
              onChange={(e) => set({ [k]: e.target.checked } as Partial<WbsStructuresSettings>)} /> {t(`pmo_wbs.${k}`)}</label>
          ))}
          {(['owner', 'raci', 'cam'] as const).map((k) => (
            <label key={k}><input type="checkbox" data-testid={`pmo-wbs-notify-${k}`} checked={draft.notify[k]}
              onChange={(e) => set({ notify: { ...draft.notify, [k]: e.target.checked } })} /> {t(`pmo_wbs.notify_${k}`)}</label>
          ))}
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm">{t('pmo_wbs.coding_separator')}
            <input className="input mt-1 w-full" data-testid="pmo-wbs-coding-separator" maxLength={3} value={draft.coding.separator}
              onChange={(e) => set({ coding: { ...draft.coding, separator: e.target.value } })} /></label>
          <label className="text-sm">{t('pmo_wbs.coding_pad')}
            <input className="input mt-1 w-full" data-testid="pmo-wbs-coding-pad" inputMode="numeric" value={draft.coding.pad}
              onChange={(e) => set({ coding: { ...draft.coding, pad: Number(e.target.value) } })} /></label>
          <label className="text-sm">{t('pmo_wbs.coding_max_depth')}
            <input className="input mt-1 w-full" data-testid="pmo-wbs-coding-max-depth" inputMode="numeric" value={draft.coding.max_depth}
              onChange={(e) => set({ coding: { ...draft.coding, max_depth: Number(e.target.value) } })} /></label>
          <label className="text-sm"><input type="checkbox" data-testid="pmo-wbs-coding-auto" checked={draft.coding.auto_code}
            onChange={(e) => set({ coding: { ...draft.coding, auto_code: e.target.checked } })} /> {t('pmo_wbs.coding_auto')}</label>
        </div>
        <div className="flex flex-wrap gap-4 text-sm">
          {KINDS.map((k) => (
            <label key={k}><input type="checkbox" data-testid={`pmo-wbs-kind-${k}`} checked={draft.structure_kinds.includes(k)}
              onChange={(e) => set({ structure_kinds: e.target.checked
                ? [...draft.structure_kinds, k] : draft.structure_kinds.filter((x) => x !== k) })} /> {k.toUpperCase()}</label>
          ))}
        </div>
        {LISTS.map((lst) => (
          <div key={lst} className="space-y-1" data-testid={`pmo-wbs-workflow-${lst}`}>
            <h4 className="text-sm font-semibold">{t(`pmo_wbs.workflow_${lst}`)}</h4>
            {draft.workflow[lst].map((e, i) => (
              <div key={workflowIds.idsFor(lst, draft.workflow[lst].length)[i]} className="grid gap-2 sm:grid-cols-5">
                <input className="input" aria-label={t('pmo_wbs.code')} data-testid={`pmo-wbs-${lst}-${i}-code`} value={e.code}
                  onChange={(ev) => setList(lst, draft.workflow[lst].map((x, j) => j === i ? { ...x, code: ev.target.value } : x))} />
                <input className="input" aria-label={t('pmo_wbs.name_en')} data-testid={`pmo-wbs-${lst}-${i}-name-en`} value={e.name_en}
                  onChange={(ev) => setList(lst, draft.workflow[lst].map((x, j) => j === i ? { ...x, name_en: ev.target.value } : x))} />
                <input className="input" aria-label={t('pmo_wbs.name_ar')} data-testid={`pmo-wbs-${lst}-${i}-name-ar`} value={e.name_ar ?? ''}
                  onChange={(ev) => setList(lst, draft.workflow[lst].map((x, j) => j === i ? { ...x, name_ar: ev.target.value } : x))} />
                <input className="input" aria-label={t('pmo_wbs.order')} data-testid={`pmo-wbs-${lst}-${i}-order`} inputMode="numeric" value={e.order}
                  onChange={(ev) => setList(lst, draft.workflow[lst].map((x, j) => j === i ? { ...x, order: Number(ev.target.value) } : x))} />
                <button type="button" className="btn btn-ghost" aria-label={t('pmo_wbs.hide')} data-testid={`pmo-wbs-${lst}-${i}-remove`}
                  onClick={() => { workflowIds.removeAt(lst, i); setList(lst, draft.workflow[lst].filter((_, j) => j !== i)); }}><Trash2 size={14} /></button>
              </div>
            ))}
            <button type="button" className="btn btn-ghost" data-testid={`pmo-wbs-${lst}-add`}
              onClick={() => setList(lst, [...draft.workflow[lst],
                { code: '', name_en: '', name_ar: '', order: draft.workflow[lst].length + 1 }])}>
              <Plus size={14} />{t('pmo_wbs.add_button')}</button>
          </div>
        ))}
        <label className="block text-sm">{t('pmo_wbs.reason')}
          <input className="input mt-1 w-full" data-testid="pmo-wbs-structures-reason" value={reason}
            onChange={(e) => setReason(e.target.value)} /></label>
        {saveSettings.isError && <p role="alert" className="text-sm text-lateInk">{errText(saveSettings.error, t)}</p>}
        <button type="button" className="btn btn-primary" data-testid="pmo-wbs-structures-save"
          disabled={!reasonOk || saveSettings.isPending}
          onClick={() => saveSettings.mutate({ settings: draft, reason: reason.trim(),
            ...(settingsQ.data?.version != null ? { version: settingsQ.data.version } : {}) },
            { onSuccess: (r) => setEdited(structuredClone(r.settings)) })}>{t('pmo_wbs.save')}</button>
      </fieldset>

      {enabled && structures.data && (
        <fieldset className="space-y-3 rounded-lg border border-line p-2 sm:p-3">
          <legend className="px-1 text-sm font-semibold">{t('pmo_wbs.obs_cbs_rbs_wps')}</legend>
          <ul className="space-y-1 text-sm" data-testid="pmo-wbs-structure-list">
            {structures.data.structures.map((x) => (
              <li key={x.id} data-testid={`pmo-wbs-structure-${x.structure_kind}-${x.code}`}>
                {x.structure_kind.toUpperCase()} · {x.code} · {x.name_en}{x.name_ar ? ` · ${x.name_ar}` : ''}</li>
            ))}
          </ul>
          {canWrite && (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <label className="text-sm">{t('pmo_wbs.kind')}
                <Select className="input mt-1 w-full" data-testid="pmo-wbs-structure-kind" value={sKind} onChange={(e) => setSKind(e.target.value)}>
                  {draft.structure_kinds.map((k) => <option key={k} value={k}>{k.toUpperCase()}</option>)}
                </Select></label>
              <label className="text-sm">{t('pmo_wbs.code')}<input className="input mt-1 w-full" data-testid="pmo-wbs-structure-code" value={sCode} onChange={(e) => setSCode(e.target.value)} /></label>
              <label className="text-sm">{t('pmo_wbs.name_en')}<input className="input mt-1 w-full" data-testid="pmo-wbs-structure-name-en" value={sNameEn} onChange={(e) => setSNameEn(e.target.value)} /></label>
              <label className="text-sm">{t('pmo_wbs.name_ar')}<input className="input mt-1 w-full" data-testid="pmo-wbs-structure-name-ar" value={sNameAr} onChange={(e) => setSNameAr(e.target.value)} /></label>
              <label className="text-sm">{t('pmo_wbs.parent')}
                <Select className="input mt-1 w-full" data-testid="pmo-wbs-structure-parent" value={sParent} onChange={(e) => setSParent(e.target.value)}>
                  <option value="">{t('pmo_wbs.no_parent')}</option>
                  {structureOptions(sKind).map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name_en}</option>)}
                </Select></label>
              <label className="text-sm">{t('pmo_wbs.owner_id')}<input className="input mt-1 w-full" data-testid="pmo-wbs-structure-owner" value={sOwner} onChange={(e) => setSOwner(e.target.value)} /></label>
              <button type="button" className="btn btn-primary self-end" data-testid="pmo-wbs-structure-save"
                disabled={!reasonOk || !sCode.trim() || !sNameEn.trim() || saveStructure.isPending}
                onClick={() => saveStructure.mutate({ reason: reason.trim(), node: {
                  structure_kind: sKind, code: sCode.trim(), name_en: sNameEn.trim(),
                  name_ar: sNameAr.trim() || null, parent_id: sParent || null, owner_id: sOwner.trim() || null } })}>
                <Plus size={14} />{t('pmo_wbs.add_button')}</button>
            </div>
          )}
          {saveStructure.isError && <p role="alert" className="text-sm text-lateInk">{errText(saveStructure.error, t)}</p>}

          <h4 className="text-sm font-semibold">{t('pmo_wbs.control_accounts')}</h4>
          <ul className="space-y-1 text-sm" data-testid="pmo-wbs-control-account-list">
            {structures.data.control_accounts.map((a) => (
              <li key={a.id} data-testid={`pmo-wbs-ca-${a.code}`}>{a.code} · {a.name_en} · {a.budget_amount} {a.budget_currency ?? ''} · {a.status}</li>
            ))}
          </ul>
          {canWrite && (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <label className="text-sm">{t('pmo_wbs.code')}<input className="input mt-1 w-full" data-testid="pmo-wbs-ca-code" value={caCode} onChange={(e) => setCaCode(e.target.value)} /></label>
              <label className="text-sm">{t('pmo_wbs.name_en')}<input className="input mt-1 w-full" data-testid="pmo-wbs-ca-name" value={caName} onChange={(e) => setCaName(e.target.value)} /></label>
              <label className="text-sm">{t('pmo_wbs.node')}
                <Select className="input mt-1 w-full" data-testid="pmo-wbs-ca-node" value={caNode} onChange={(e) => setCaNode(e.target.value)}>
                  <option value="">{t('pmo_wbs.pick')}</option>
                  {nodes.map((n) => <option key={n.id} value={n.id}>{n.code} · {n.name}</option>)}
                </Select></label>
              <label className="text-sm">OBS
                <Select className="input mt-1 w-full" data-testid="pmo-wbs-ca-obs" value={caObs} onChange={(e) => setCaObs(e.target.value)}>
                  <option value="">{t('pmo_wbs.pick')}</option>
                  {structureOptions('obs').map((x) => <option key={x.id} value={x.code}>{x.code}</option>)}
                </Select></label>
              <label className="text-sm">CBS
                <Select className="input mt-1 w-full" data-testid="pmo-wbs-ca-cbs" value={caCbs} onChange={(e) => setCaCbs(e.target.value)}>
                  <option value="">{t('pmo_wbs.pick')}</option>
                  {structureOptions('cbs').map((x) => <option key={x.id} value={x.code}>{x.code}</option>)}
                </Select></label>
              <label className="text-sm">{t('pmo_wbs.cam_id')}<input className="input mt-1 w-full" data-testid="pmo-wbs-ca-cam" value={caCam} onChange={(e) => setCaCam(e.target.value)} /></label>
              <label className="text-sm">{t('pmo_wbs.budget')}<input className="input mt-1 w-full" data-testid="pmo-wbs-ca-budget" inputMode="decimal" value={caBudget} onChange={(e) => setCaBudget(e.target.value)} /></label>
              <label className="text-sm">{t('pmo_wbs.currency')}<input className="input mt-1 w-full" data-testid="pmo-wbs-ca-currency" maxLength={3} value={caCurrency} onChange={(e) => setCaCurrency(e.target.value.toUpperCase())} /></label>
              <label className="text-sm">{t('pmo_wbs.ev_method')}
                <Select className="input mt-1 w-full" data-testid="pmo-wbs-ca-method" value={caMethod} onChange={(e) => setCaMethod(e.target.value)}>
                  {EV_METHODS.map((m) => <option key={m} value={m}>{t(`pmo_wbs.ev_${m}`)}</option>)}
                </Select></label>
              <button type="button" className="btn btn-primary self-end" data-testid="pmo-wbs-ca-save"
                disabled={!reasonOk || !caCode.trim() || !caName.trim() || saveAccount.isPending}
                onClick={() => saveAccount.mutate({ reason: reason.trim(), account: {
                  code: caCode.trim(), name_en: caName.trim(), wbs_node_id: caNode || null,
                  obs_code: caObs || null, cbs_code: caCbs || null, cam_id: caCam.trim() || null,
                  budget_amount: Number(caBudget) || 0, budget_currency: caCurrency.trim() || null,
                  earned_value_method: caMethod, status: 'open' } })}>
                <Plus size={14} />{t('pmo_wbs.add_button')}</button>
            </div>
          )}
          {saveAccount.isError && <p role="alert" className="text-sm text-lateInk">{errText(saveAccount.error, t)}</p>}
        </fieldset>
      )}

      {enabled && dictionary.data && (
        <fieldset className="space-y-3 rounded-lg border border-line p-2 sm:p-3">
          <legend className="px-1 text-sm font-semibold">{t('pmo_wbs.dictionary')}</legend>
          <StandardTable<NonNullable<typeof dictionary.data>['dictionary'][number]> screen="pmo-wbs-dictionary" testid="pmo-wbs-dictionary" exportName="pmo-wbs-dictionary"
            rows={dictionary.data.dictionary} rowId={(d) => d.id} rowTestId={(d) => `pmo-wbs-dict-${d.code}`}
            cols={[
              { id: 'code', label: t('pmo_wbs.code'), w: 140, pinned: true, cell: (d) => d.code, text: (d) => d.code },
              { id: 'name', label: t('pmo_wbs.name'), w: 220, cell: (d) => d.name, text: (d) => d.name },
              { id: 'kind', label: t('pmo_wbs.node_kind'), w: 140, cell: (d) => t(`pmo_wbs.node_kind_${d.node_kind}`), text: (d) => t(`pmo_wbs.node_kind_${d.node_kind}`) },
              { id: 'description', label: t('pmo_wbs.dictionary_description'), w: 260, multi: true, cell: (d) => d.dictionary_description ?? '-', text: (d) => d.dictionary_description ?? '' },
              { id: 'structures', label: 'OBS/CBS/RBS/WPS', w: 200, cell: (d) => [d.obs_code, d.cbs_code, d.rbs_code, d.wps_code].filter(Boolean).join(' / ') || '-', text: (d) => [d.obs_code, d.cbs_code, d.rbs_code, d.wps_code].filter(Boolean).join(' / ') },
              { id: 'control_account', label: t('pmo_wbs.control_account'), w: 160, cell: (d) => d.control_account_code ?? '-', text: (d) => d.control_account_code ?? '' },
              { id: 'workflow_step', label: t('pmo_wbs.workflow_step'), w: 150, cell: (d) => d.workflow_step_code ?? '-', text: (d) => d.workflow_step_code ?? '' },
              { id: 'raci', label: 'RACI', w: 140, cell: (d) => d.raci.map((r) => r.role).join(' ') || '-', text: (d) => d.raci.map((r) => r.role).join(' ') },
            ]} />
          {canWrite && (
            <div className="space-y-2">
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-sm">{t('pmo_wbs.node')}
                  <Select className="input mt-1 w-full" data-testid="pmo-wbs-assign-node" value={nodeId} onChange={(e) => setNodeId(e.target.value)}>
                    <option value="">{t('pmo_wbs.pick')}</option>
                    {nodes.map((n) => <option key={n.id} value={n.id}>{n.code} · {n.name}</option>)}
                  </Select></label>
                {assignField('node_kind', t('pmo_wbs.node_kind'), NODE_KINDS.map((k) => ({ value: k, label: t(`pmo_wbs.node_kind_${k}`) })))}
                {assignField('dictionary_description', t('pmo_wbs.dictionary_description'))}
                {assignField('dictionary_includes', t('pmo_wbs.dictionary_includes'))}
                {assignField('dictionary_excludes', t('pmo_wbs.dictionary_excludes'))}
                {assignField('acceptance_criteria', t('pmo_wbs.acceptance_criteria'))}
                {assignField('owner_id', t('pmo_wbs.owner_id'))}
                {assignField('obs_code', 'OBS', structureOptions('obs').map((x) => ({ value: x.code, label: x.code })))}
                {assignField('cbs_code', 'CBS', structureOptions('cbs').map((x) => ({ value: x.code, label: x.code })))}
                {assignField('rbs_code', 'RBS', structureOptions('rbs').map((x) => ({ value: x.code, label: x.code })))}
                {assignField('wps_code', 'WPS', structureOptions('wps').map((x) => ({ value: x.code, label: x.code })))}
                {assignField('control_account_code', t('pmo_wbs.control_account'),
                  (structures.data?.control_accounts ?? []).map((a) => ({ value: a.code, label: a.code })))}
                {assignField('workflow_step_code', t('pmo_wbs.workflow_step'), listOptions('sequence'))}
                {assignField('phase_code', t('pmo_wbs.phase'), listOptions('phases'))}
                {assignField('gate_code', t('pmo_wbs.gate'), listOptions('gates'))}
                {assignField('milestone_code', t('pmo_wbs.milestone'), listOptions('milestones'))}
                {assignField('task_ref', t('pmo_wbs.task_ref'), listOptions('tasks'))}
                {assignField('budget_amount', t('pmo_wbs.budget'))}
                {assignField('budget_currency', t('pmo_wbs.currency'))}
              </div>
              <div className="space-y-1" data-testid="pmo-wbs-raci">
                <h4 className="text-sm font-semibold">RACI</h4>
                {raci.map((r, i) => (
                  <div key={raciIds.ids[i]} className="grid gap-2 sm:grid-cols-3">
                    <input className="input" aria-label={t('pmo_wbs.owner_id')} data-testid={`pmo-wbs-raci-${i}-user`} value={r.user_id}
                      onChange={(e) => setRaci(raci.map((x, j) => j === i ? { ...x, user_id: e.target.value } : x))} />
                    <Select className="input" aria-label="RACI" data-testid={`pmo-wbs-raci-${i}-role`} value={r.role}
                      onChange={(e) => setRaci(raci.map((x, j) => j === i ? { ...x, role: e.target.value } : x))}>
                      {['R', 'A', 'C', 'I'].map((role) => <option key={role} value={role}>{role}</option>)}
                    </Select>
                    <button type="button" className="btn btn-ghost" aria-label={t('pmo_wbs.hide')}
                      onClick={() => { raciIds.removeAt(i); setRaci(raci.filter((_, j) => j !== i)); }}><Trash2 size={14} /></button>
                  </div>
                ))}
                <button type="button" className="btn btn-ghost" data-testid="pmo-wbs-raci-add"
                  onClick={() => setRaci([...raci, { user_id: '', role: 'R' }])}><Plus size={14} />RACI</button>
              </div>
              {saveNodeStructure.isError && <p role="alert" className="text-sm text-lateInk">{errText(saveNodeStructure.error, t)}</p>}
              <button type="button" className="btn btn-primary" data-testid="pmo-wbs-assign-save"
                disabled={!reasonOk || !nodeId || saveNodeStructure.isPending}
                onClick={() => saveNodeStructure.mutate({ nodeId, reason: reason.trim(), structure: {
                  ...Object.fromEntries(Object.entries(assign).map(([k, v]) => [k, v.trim() === '' ? null : v.trim()])),
                  budget_amount: assign.budget_amount?.trim() ? Number(assign.budget_amount) : null,
                  raci: raci.filter((r) => r.user_id.trim() !== ''),
                } })}>{t('pmo_wbs.save')}</button>
            </div>
          )}
        </fieldset>
      )}
    </div>
  );
}
