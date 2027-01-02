import { ScreenSettingsLink } from '@/components/ScreenSettingsLink';
import { UserPlus, UserMinus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BulkError, useAssignments, useEditAssignments, useEndByRole, useRoles, useUnknownAssignmentModules } from '@/api/admin';
import { ScopePicker } from '@/components/ScopePicker';
import { useRegions } from '@/api/sites';
import { useProjectDirectory } from '@/api/projects';
import { AccessGuide } from '@/components/AccessGuide';
import { AssignDialog } from '@/components/AssignDialog';
import { errText, FormDialog } from '@/components/FormDialog';
import { PersonTag } from '@/components/PersonTag';
import { UnifiedFilter } from '@/components/UnifiedFilter';
import { decodeFilter, encodeFilter } from '@/api/views';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';

/** By-role view of assignments (`GET /assignments`): pick a role, assign many people at once, or end many rows at once. */
export function Assignments() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const toast = useToast();
  const roles = useRoles(), regions = useRegions(), directory = useProjectDirectory();
  const [roleId, setRoleId] = useState(''), [ended, setEnded] = useState(false);
  const [adv, setAdv] = useState('');
  const list = useAssignments({ role_id: roleId, include_ended: ended, filter: adv || undefined });
  const end = useEndByRole();
  const unknown = useUnknownAssignmentModules();
  const strays = unknown.data?.items ?? [];
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [dlg, setDlg] = useState<null | 'assign' | 'end'>(null);
  const rows = (list.data?.pages ?? []).flatMap((p) => p.items);
  // Edit the project scope of an existing assignment (12312): named projects, or 'all' =
  // explicit delegated portfolio authority (server refuses without portfolio membership).
  const [editRow, setEditRow] = useState<(typeof rows)[number] | null>(null);
  const [editProj, setEditProj] = useState<'all' | string[]>([]);
  const [widenOk, setWidenOk] = useState(false);
  const edit = useEditAssignments(editRow?.user.id ?? '');
  // Membership intersection preview (12312): naming a project the person is not a
  // member of grants nothing there until membership is added -- shown before saving.
  const memberIds = new Set(editRow?.member_project_ids ?? []);
  const noMembership = editRow && editProj !== 'all' && editRow.member_project_ids
    ? editProj.filter((id) => !memberIds.has(id)) : [];
  // Widening (a project added, or 'all' newly chosen) needs an explicit confirmation;
  // narrowing alone never does.
  const widening = !!editRow && (editProj === 'all'
    ? editRow.project_ids !== 'all'
    : editRow.project_ids !== 'all' && editProj.some((id) => !((editRow.project_ids ?? []) as string[]).includes(id)));
  const total = list.data?.pages[0]?.page.total ?? 0;
  const rname = (r: { name_en: string; name_ar?: string | null }) => (ar && r.name_ar) || r.name_en;
  const regionName = (id: number) => { const r = regions.data?.find((x) => x.id === id); return r ? rname(r) : String(id); };
  const projectName = (id: string) => { const x = directory.data?.projects.find((y) => y.id === id); return x ? `${x.code} · ${rname(x)}` : id.slice(0, 8); };
  const chosen = rows.filter((r) => sel.has(r.id) && r.is_active_now);
  const toggle = (id: string, v: boolean) => setSel((p) => { const n = new Set(p); if (v) n.add(id); else n.delete(id); return n; });
  const bulkErr = end.error instanceof BulkError ? end.error : null;
  return (
    <div data-testid="page-assignments">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="me-auto"><h2 className="text-lg font-bold">{t('assign.title_page')}</h2><p className="text-mute">{t('assign.subtitle')}</p></div>
        <button className="btn btn-accent" data-testid="assignments-assign" disabled={!roleId} onClick={() => setDlg('assign')}><UserPlus size={16} />{t('assign.assign_to_role')}</button>
        <button className="btn" data-testid="assignments-end" disabled={!chosen.length} onClick={() => { end.reset(); setDlg('end'); }}><UserMinus size={16} />{t('assign.end_submit')} ({chosen.length})</button>
        <ScreenSettingsLink screen="assignments" />
        <button type="button" className="btn btn-accent" data-testid="assignments-assign" disabled={!roleId} onClick={() => setDlg('assign')}><UserPlus size={16} />{t('assign.assign_to_role')}</button>
        <button type="button" className="btn" data-testid="assignments-end" disabled={!chosen.length} onClick={() => { end.reset(); setDlg('end'); }}><UserMinus size={16} />{t('assign.end_submit')} ({chosen.length})</button>
      </div>
      <AccessGuide />
      {strays.length > 0 && (
        <div className="card mb-3 p-3 text-sm" role="status" data-testid="assignments-unknown-modules">
          <p className="font-semibold">{t('assign.unknown_title', { count: strays.length })}</p>
          <p className="text-mute">{t('assign.unknown_note')}</p>
          <ul className="mt-2 list-disc ps-5">
            {strays.map((m) => <li key={m.module_key} data-testid={`assignments-unknown-${m.module_key}`}><code>{m.module_key}</code>: {t('assign.unknown_counts', { assignments: m.assignments, users: m.users })}</li>)}
          </ul>
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Select className="input w-auto" data-testid="assignments-role" aria-label={t('users.role')} value={roleId} onChange={(e) => { setRoleId(e.target.value); setSel(new Set()); }}>
          <option value="">{t('assign.all_roles')}</option>
          {(roles.data ?? []).map((r) => <option key={r.id} value={r.id}>{rname(r)}</option>)}
        </Select>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="assignments-ended" checked={ended} onChange={(e) => setEnded(e.target.checked)} />{t('assign.include_ended')}</label>
        <UnifiedFilter screen="assignments" value={decodeFilter(adv)} onChange={(tree) => setAdv(encodeFilter(tree))} onClearAll={() => setAdv('')} />
        <span className="text-sm text-mute" data-testid="assignments-total">{t('assign.total', { count: total })}</span>
      </div>
      <div className="card overflow-x-auto"><table className="w-full text-sm">
  <caption className="sr-only">{t('assign.title_page')}</caption>
        <thead className="border-b border-line bg-card2 text-mute"><tr>
          <th className="w-8 p-2" /><th className="p-2 text-start">{t('assign.person')}</th><th className="p-2 text-start">{t('users.role')}</th><th className="p-2 text-start">{t('assign.level')}</th>
          <th className="p-2 text-start">{t('assign.regions')}</th><th className="p-2 text-start">{t('assign.projects')}</th><th className="p-2 text-start">{t('assign.modules')}</th><th className="p-2 text-start">{t('assign.validity')}</th><th className="p-2 text-start">{t('users.status')}</th><th className="p-2" />
        </tr></thead>
        <tbody data-testid="assignments-list">
          {rows.map((a) => (
            <tr key={a.id} className="border-b border-line" data-testid={`assignment-row-${a.user.employee_id}-${a.role.code}`}>
              <td className="p-2"><input type="checkbox" aria-label={t('assign.select_row')} data-testid={`assignment-select-${a.user.employee_id}-${a.role.code}`} disabled={!a.is_active_now} checked={sel.has(a.id)} onChange={(e) => toggle(a.id, e.target.checked)} /></td>
              <td className="p-2"><PersonTag name={a.user.display_name} employeeId={a.user.employee_id} /></td>
              <td className="p-2">{rname(a.role)}</td>
              <td className="p-2">{t(`level_name.${a.permission_level}`)} · {t(`team.${a.team ?? 'none'}`)}</td>
              <td className="p-2">{a.region_ids === 'all' ? t('common.all') : a.region_ids.map(regionName).join(', ')}</td>
              <td className="p-2" data-testid={`assignment-projects-${a.user.employee_id}-${a.role.code}`}>{a.project_ids === 'all' ? t('common.all') : (a.project_ids ?? []).length ? (a.project_ids ?? []).map(projectName).join(', ') : t('assign.no_projects')}</td>
              <td className="p-2">{a.module_keys === 'all' ? t('common.all') : t('deleg.n_modules', { count: a.module_keys.length })}</td>
              <td className="mono p-2 text-xs">{a.valid_from.slice(0, 10)} → {a.valid_to ? a.valid_to.slice(0, 10) : t('assign.open_ended')}</td>
              <td className="p-2"><span className={`chip ${a.is_active_now ? 'bg-doneBg text-doneInk' : 'bg-lockBg text-lockInk'}`}>{a.is_active_now ? t('assign.status_active') : t('assign.status_ended')}</span></td>
              <td className="p-2">{a.is_active_now && <button type="button" className="btn" data-testid={`assignment-edit-projects-${a.user.employee_id}-${a.role.code}`} onClick={() => { setEditRow(a); setEditProj(a.project_ids ?? []); setWidenOk(false); edit.reset(); }}>{t('assign.edit_projects')}</button>}</td>
            </tr>
          ))}
          {list.isSuccess && !rows.length && <tr><td colSpan={10} className="p-6 text-center text-mute" data-testid="assignments-empty">{t('assign.empty')}</td></tr>}
        </tbody>
      </table></div>
      {list.hasNextPage && <button type="button" className="btn mt-3" data-testid="assignments-more" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{t('assign.load_more')}</button>}
      {dlg === 'assign' && <AssignDialog open onClose={() => setDlg(null)} initialMode="role" initialRoleIds={[roleId]} />}
      {editRow && (
        <FormDialog open onClose={() => setEditRow(null)} testid="edit-projects-dialog" title={t('assign.edit_projects_title')}
          submitLabel={t('assign.edit_projects')} busy={edit.isPending}
          disabled={(editProj !== 'all' && !editProj.length) || (widening && !widenOk)}
          error={edit.isError ? errText(edit.error, t) : null}
          onSubmit={(reason) => edit.mutate({ rows: [editRow], patch: { project_ids: editProj }, reason }, { onSuccess: () => setEditRow(null) })}>
          <ScopePicker id="edit-projects" allLabel={t('assign.projects_all_portfolio')} label={t('assign.projects')}
            options={(directory.data?.projects ?? []).filter((x) => x.is_active).map((x): [string, string] => [x.id, `${x.code} · ${rname(x)}`])}
            value={editProj} onChange={setEditProj} />
          <p className="text-sm text-mute">{t('assign.projects_hint')}</p>
          {editProj !== 'all' && !editProj.length && <p className="text-sm text-lateInk" role="alert" data-testid="edit-projects-needed">{t('assign.projects_needed')}</p>}
          {noMembership.length > 0 && (
            <p className="text-sm text-lateInk" role="alert" data-testid="edit-projects-no-membership">
              {t('assign.projects_no_membership', { projects: noMembership.map(projectName).join(', ') })}
            </p>
          )}
          {widening && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="edit-projects-confirm-widen" checked={widenOk} onChange={(e) => setWidenOk(e.target.checked)} />
              {t('assign.projects_widen_confirm')}
            </label>
          )}
        </FormDialog>
      )}
      {dlg === 'end' && (
        <FormDialog open onClose={() => setDlg(null)} testid="end-dialog" title={t('assign.end_title', { count: chosen.length })} submitLabel={t('assign.end_submit')} busy={end.isPending}
          error={end.isError ? (bulkErr ? `${errText(end.error, t)} (${bulkErr.result.failed.length})` : errText(end.error, t)) : null}
          onSubmit={(reason) => end.mutate({ rows: chosen, reason }, {
            onSuccess: (r) => { toast(r.failed.length ? t('assign.ended_partial', { done: r.done.length, failed: r.failed.length }) : t('assign.ended', { count: r.done.length })); setSel(new Set()); setDlg(null); },
          })}>
          <ul className="card max-h-40 overflow-y-auto p-1 text-sm">{chosen.map((a) => <li key={a.id} className="px-1 py-0.5">{a.user.display_name} · {rname(a.role)}</li>)}</ul>
        </FormDialog>
      )}
    </div>
  );
}
