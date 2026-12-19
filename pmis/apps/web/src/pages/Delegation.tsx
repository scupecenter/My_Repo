import { Plus, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useCatalogue, useCreateDelegation, useDelegations, useGroups, useRevokeDelegation, useRoles } from '@/api/admin';
import { useMe } from '@/api/hooks';
import { regionChoice, useRegions } from '@/api/sites';
import type { DelegableRight, UserPickerItem } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { PeoplePicker } from '@/components/PeoplePicker';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { PersonTag } from '@/components/PersonTag';
import { ScopePicker } from '@/components/ScopePicker';
import { useToast } from '@/components/Toast';
import { DateInput } from '@/components/DateInput';

const RIGHTS: DelegableRight[] = ['unlock', 'skip', 'mark_na', 'accept_without_document', 'accept_without_workflow', 'reopen', 'edit_date', 'reassign', 'users.edit', 'assignments.edit', 'groups.edit', 'matrix.edit', 'roles.edit', 'profiles.edit', 'settings.edit', 'integrations.view', 'settings.view', 'documents.edit', 'templates.edit', 'fields.edit', 'workflow.edit', 'workflow.publish', 'workflow.migrate', 'warehouse.items.edit', 'users.two_factor', 'views.share', 'views.manage'];
const TONE: Record<string, string> = { active: 'bg-doneBg text-doneInk', scheduled: 'bg-openBg text-openInk', expired: 'bg-lockBg text-lockInk', revoked: 'bg-lateBg text-lateInk' };
const STATES = ['active', 'scheduled', 'expired', 'revoked', 'all'];

function GrantDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true);
  const create = useCreateDelegation();
  const { i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const regions = useRegions(), roles = useRoles(), groups = useGroups(), catalogue = useCatalogue();
  const rights_all = catalogue.data?.delegable_rights ?? RIGHTS;
  const [kind, setKind] = useState<'user' | 'role' | 'group'>('user');
  const [targetId, setTargetId] = useState('');
  const [reg, setReg] = useState<'all' | number[]>('all');
  const [redeleg, setRedeleg] = useState(false);
  const [to, setTo] = useState<UserPickerItem[]>([]);
  const [scope, setScope] = useState<'full' | 'partial'>('partial');
  const [rights, setRights] = useState<DelegableRight[]>([]);
  const [mods, setMods] = useState<string[]>([]);
  const [from, setFrom] = useState('2026-10-25');
  const [until, setUntil] = useState('');
  const self = kind === 'user' && to[0]?.id === me.data?.user.id;
  const bad = (kind === 'user' ? !to.length : !targetId) || self || (reg !== 'all' && !reg.length) || (scope === 'partial' && !rights.length) || !from || (!!until && until < from);
  return (
    <FormDialog open onClose={onClose} wide testid="delegation-dialog" title={t('deleg.grant')} disabled={bad} busy={create.isPending} error={create.isError ? errText(create.error, t) : null}
      onSubmit={(reason) => create.mutate({ target_kind: kind, target_id: kind === 'user' ? to[0].id : targetId, region_codes: reg === 'all' ? [] : reg, module_codes: scope === 'full' ? mods : [], allow_redelegate: redeleg, scope, ...(scope === 'partial' ? { rights } : {}), valid_from: `${from}T00:00:00Z`, valid_to: until ? `${until}T23:59:59Z` : null, reason }, { onSuccess: () => { toast(t('deleg.saved')); onClose(); } })}>
      <div className="flex gap-3 text-sm" data-testid="deleg-kind">
        {(['user', 'role', 'group'] as const).map((k) => <label key={k} className="flex items-center gap-1"><input type="radio" name="deleg-kind" data-testid={`deleg-kind-${k}`} checked={kind === k} onChange={() => { setKind(k); setTargetId(''); }} />{t(`deleg.kind_${k}`)}</label>)}
      </div>
      <div><b className="text-sm">{t('deleg.to')}</b>
        {kind === 'user' ? <PeoplePicker id="deleg-to" single value={to} onChange={setTo} blockId={me.data?.user.id} blockHint={t('deleg.self_blocked')} />
          : <select className="input mt-1" data-testid="deleg-target" aria-label={t('deleg.to')} value={targetId} onChange={(e) => setTargetId(e.target.value)}>
            <option value="">—</option>
            {kind === 'role' ? (roles.data ?? []).filter((r) => r.is_active).map((r) => <option key={r.id} value={r.id}>{(ar && r.name_ar) || r.name_en}</option>) : (groups.data ?? []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>}</div>
      <div className="flex gap-3 text-sm">
        {(['partial', 'full'] as const).map((s) => <label key={s} className="flex items-center gap-1"><input type="radio" name="deleg-scope" data-testid={`deleg-scope-${s}`} checked={scope === s} onChange={() => setScope(s)} />{t(`deleg.scope_${s}`)}</label>)}
      </div>
      {scope === 'partial' && (
        <fieldset data-testid="deleg-rights"><legend className="text-sm font-semibold">{t('deleg.rights')}</legend>
          <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">{rights_all.map((r) => (
            <label key={r} className="flex items-center gap-1"><input type="checkbox" data-testid={`deleg-right-${r}`} checked={rights.includes(r)} onChange={(e) => setRights(e.target.checked ? [...rights, r] : rights.filter((x) => x !== r))} />{t(`right.${r}`)}</label>))}</div></fieldset>
      )}
      <ScopePicker id="deleg-regions" label={t('assign.regions')} options={(regions.data ?? []).map((r) => regionChoice(r, ar, t))} value={reg} onChange={setReg} />
      {scope === 'full' && (
        <fieldset data-testid="deleg-modules"><legend className="text-sm font-semibold">{t('deleg.modules_limit')}</legend>
          <p className="text-xs text-mute">{t('deleg.modules_hint')}</p>
          <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">{(catalogue.data?.modules ?? []).map((m) => (
            <label key={m.key} className="flex items-center gap-1"><input type="checkbox" data-testid={`deleg-module-${m.key}`} checked={mods.includes(m.key)} onChange={(e) => setMods(e.target.checked ? [...mods, m.key] : mods.filter((x) => x !== m.key))} />{(ar && m.name_ar) || m.name_en}</label>
          ))}</div>
        </fieldset>
      )}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="deleg-redelegate" checked={redeleg} onChange={(e) => setRedeleg(e.target.checked)} />{t('deleg.allow_redelegate')}</label>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm font-semibold">{t('deleg.from')}<DateInput className="input mt-1 font-normal" data-testid="deleg-from" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-sm font-semibold">{t('deleg.until')}<DateInput className="input mt-1 font-normal" data-testid="deleg-until" value={until} onChange={(e) => setUntil(e.target.value)} /><span className="text-xs font-normal text-mute">{t('deleg.until_hint')}</span></label>
      </div>
    </FormDialog>
  );
}

const key = (d: { to_user?: { employee_id?: string | null } | null; target?: { id: string } }) => d.to_user?.employee_id ?? d.target?.id ?? '';

export function Delegation() {
  const { t } = useTranslation();
  const toast = useToast();
  const [state, setState] = useState('active');
  const list = useDelegations(state), revoke = useRevokeDelegation();
  const [params, setParams] = useSearchParams();
  const [dlg, setDlgState] = useState<null | 'grant' | string>(params.get('grant') === '1' ? 'grant' : null);
  const setDlg = (v: null | 'grant' | string) => { setDlgState(v); if (params.has('grant')) { params.delete('grant'); setParams(params, { replace: true }); } };
  type Row = NonNullable<typeof list.data>[number];
  const scopeText = (d: Row) => (d.scope === 'full' ? t('deleg.scope_full') : (d.rights ?? []).map((r) => t(`right.${r}`)).join(', '));
  const regionText = (d: Row) => `${d.region_codes?.length ? t('deleg.n_regions', { count: d.region_codes.length }) : t('deleg.all_regions')}${d.module_codes?.length ? ` · ${d.module_codes.join(', ')}` : ''}${d.allow_redelegate ? ` · ${t('deleg.redelegate_on')}` : ''}`;
  const validity = (d: Row) => `${d.valid_from.slice(0, 10)} → ${d.valid_to ? d.valid_to.slice(0, 10) : t('assign.open_ended')}`;
  const toText = (d: Row) => (d.to_user ? d.to_user.display_name : `${t(`deleg.kind_${d.target_kind}`)}: ${d.target?.label ?? ''}`);
  const cols: StdCol<Row>[] = [
    { id: 'to', label: t('deleg.to'), w: 220, pinned: true, card: 'title', cell: (d) => (d.to_user ? <PersonTag name={d.to_user.display_name} employeeId={d.to_user.employee_id} /> : <span className="chip bg-card2">{t(`deleg.kind_${d.target_kind}`)}: {d.target?.label}</span>), text: toText, groupable: true },
    { id: 'scope', label: t('deleg.scope'), w: 260, multi: true, cell: (d) => <>{scopeText(d)}<div className="text-xs text-mute" data-testid={`deleg-scope-${key(d)}`}>{regionText(d)}</div></>, text: (d) => `${scopeText(d)} ${regionText(d)}` },
    { id: 'validity', label: t('deleg.validity'), w: 200, card: 'line', cell: (d) => <span className="mono text-xs">{validity(d)}</span>, text: validity },
    { id: 'state', label: t('users.status'), w: 110, card: 'status', cell: (d) => <span className={`chip ${TONE[d.state]}`}>{t(`deleg.state_${d.state}`)}</span>, text: (d) => t(`deleg.state_${d.state}`), groupable: true },
    { id: 'reason', label: t('common.reason'), w: 240, card: 'line', cell: (d) => <span className="text-mute">{d.reason}</span>, text: (d) => d.reason ?? '' },
    { id: 'act', label: '', w: 130, action: true, cell: (d) => (d.state === 'active' || d.state === 'scheduled') ? <button className="btn" data-testid={`deleg-revoke-${key(d)}`} onClick={() => setDlg(d.id)}><Undo2 size={14} />{t('deleg.revoke')}</button> : null, text: () => '' },
  ];
  return (
    <div data-testid="page-delegation">
      <div className="mb-4 flex items-center gap-3">
        <div className="me-auto"><h2 className="text-lg font-bold">{t('deleg.title')}</h2><p className="text-mute">{t('deleg.subtitle')}</p></div>
        <button className="btn btn-accent" data-testid="deleg-new" onClick={() => setDlg('grant')}><Plus size={16} />{t('deleg.grant')}</button>
      </div>
      <div role="tablist" className="mb-3 flex flex-wrap gap-1">
        {STATES.map((s) => <button key={s} role="tab" aria-selected={state === s} data-testid={`deleg-tab-${s}`} className={`btn ${state === s ? 'btn-accent' : ''}`} onClick={() => setState(s)}>{t(`deleg.state_${s}`)}</button>)}
      </div>
      <StandardTable screen="delegations" testid="deleg" cols={cols} rows={list.data ?? []} rowId={(d) => d.id} rowTestId={(d) => `deleg-row-${key(d)}`} loading={list.isLoading} empty={t('deleg.empty')} noun="items" exportName="delegations" />
      {dlg === 'grant' && <GrantDialog onClose={() => setDlg(null)} />}
      {dlg && dlg !== 'grant' && (
        <FormDialog open onClose={() => setDlg(null)} testid="revoke-dialog" title={t('deleg.revoke')} busy={revoke.isPending} error={revoke.isError ? errText(revoke.error, t) : null}
          onSubmit={(reason) => { revoke.mutate({ id: dlg, reason }, { onSuccess: () => toast(t('deleg.revoked')), onError: (e) => toast(errText(e, t), 'err') }); setDlg(null); }} />
      )}
    </div>
  );
}
