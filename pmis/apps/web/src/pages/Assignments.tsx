import { ScreenSettingsLink } from '@/components/ScreenSettingsLink';
import { UserPlus, UserMinus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Assignment } from '@/api/types';
import { BulkError, useAssignments, useEndByRole, useRoles, useUnknownAssignmentModules } from '@/api/admin';
import { useRegions } from '@/api/sites';
import { AccessGuide } from '@/components/AccessGuide';
import { AssignDialog } from '@/components/AssignDialog';
import { errText, FormDialog } from '@/components/FormDialog';
import { PersonTag } from '@/components/PersonTag';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { UnifiedFilter } from '@/components/UnifiedFilter';
import { decodeFilter, encodeFilter } from '@/api/views';
import { useToast } from '@/components/Toast';

/** By-role view of assignments (`GET /assignments`): pick a role, assign many people at once, or end many rows at once. */
export function Assignments() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const toast = useToast();
  const roles = useRoles(), regions = useRegions();
  const [roleId, setRoleId] = useState(''), [ended, setEnded] = useState(false);
  const [adv, setAdv] = useState('');
  const list = useAssignments({ role_id: roleId, include_ended: ended, filter: adv || undefined });
  const end = useEndByRole();
  const unknown = useUnknownAssignmentModules();
  const strays = unknown.data?.items ?? [];
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [dlg, setDlg] = useState<null | 'assign' | 'end'>(null);
  const rows = (list.data?.pages ?? []).flatMap((p) => p.items);
  const total = list.data?.pages[0]?.page.total ?? 0;
  const rname = (r: { name_en: string; name_ar?: string | null }) => (ar && r.name_ar) || r.name_en;
  const regionName = (id: number) => { const r = regions.data?.find((x) => x.id === id); return r ? rname(r) : String(id); };
  const chosen = rows.filter((r) => sel.has(r.id) && r.is_active_now);
  const toggle = (id: string, v: boolean) => setSel((p) => { const n = new Set(p); if (v) n.add(id); else n.delete(id); return n; });
  const bulkErr = end.error instanceof BulkError ? end.error : null;
  const cols: StdCol<Assignment>[] = [
    { id: 'select', label: '', w: 44, min: 44, max: 44, pinned: true, action: true, text: () => '', cell: (a) => <input type="checkbox" aria-label={t('assign.select_row')} data-testid={`assignment-select-${a.user.employee_id}-${a.role.code}`} disabled={!a.is_active_now} checked={sel.has(a.id)} onChange={(e) => toggle(a.id, e.target.checked)} /> },
    { id: 'person', label: t('assign.person'), w: 220, min: 120, cell: (a) => <PersonTag name={a.user.display_name} employeeId={a.user.employee_id} />, text: (a) => `${a.user.display_name} ${a.user.employee_id}` },
    { id: 'role', label: t('users.role'), w: 180, min: 90, cell: (a) => rname(a.role), text: (a) => rname(a.role) },
    { id: 'level', label: t('assign.level'), w: 200, min: 100, cell: (a) => `${t(`level_name.${a.permission_level}`)} · ${t(`team.${a.team ?? 'none'}`)}`, text: (a) => `${t(`level_name.${a.permission_level}`)} ${t(`team.${a.team ?? 'none'}`)}` },
    { id: 'regions', label: t('assign.regions'), w: 200, min: 100, multi: true, cell: (a) => (a.region_ids === 'all' ? t('common.all') : a.region_ids.map(regionName).join(', ')), text: (a) => (a.region_ids === 'all' ? t('common.all') : a.region_ids.map(regionName).join(', ')) },
    { id: 'modules', label: t('assign.modules'), w: 140, min: 90, cell: (a) => (a.module_keys === 'all' ? t('common.all') : t('deleg.n_modules', { count: a.module_keys.length })), text: (a) => (a.module_keys === 'all' ? t('common.all') : t('deleg.n_modules', { count: a.module_keys.length })) },
    { id: 'validity', label: t('assign.validity'), w: 220, min: 120, cell: (a) => <span className="mono text-xs">{a.valid_from.slice(0, 10)} → {a.valid_to ? a.valid_to.slice(0, 10) : t('assign.open_ended')}</span>, text: (a) => `${a.valid_from.slice(0, 10)} ${a.valid_to ? a.valid_to.slice(0, 10) : ''}` },
    { id: 'status', label: t('users.status'), w: 120, min: 80, cell: (a) => <span className={`chip ${a.is_active_now ? 'bg-doneBg text-doneInk' : 'bg-lockBg text-lockInk'}`}>{a.is_active_now ? t('assign.status_active') : t('assign.status_ended')}</span>, text: (a) => (a.is_active_now ? t('assign.status_active') : t('assign.status_ended')) },
  ];
  return (
    <div data-testid="page-assignments">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="me-auto"><h2 className="text-lg font-bold">{t('assign.title_page')}</h2><p className="text-mute">{t('assign.subtitle')}</p></div>
        <button className="btn btn-accent" data-testid="assignments-assign" disabled={!roleId} onClick={() => setDlg('assign')}><UserPlus size={16} />{t('assign.assign_to_role')}</button>
        <button className="btn" data-testid="assignments-end" disabled={!chosen.length} onClick={() => { end.reset(); setDlg('end'); }}><UserMinus size={16} />{t('assign.end_submit')} ({chosen.length})</button>
        <ScreenSettingsLink screen="assignments" />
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
        <select className="input w-auto" data-testid="assignments-role" aria-label={t('users.role')} value={roleId} onChange={(e) => { setRoleId(e.target.value); setSel(new Set()); }}>
          <option value="">{t('assign.all_roles')}</option>
          {(roles.data ?? []).map((r) => <option key={r.id} value={r.id}>{rname(r)}</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="assignments-ended" checked={ended} onChange={(e) => setEnded(e.target.checked)} />{t('assign.include_ended')}</label>
        <UnifiedFilter screen="assignments" value={decodeFilter(adv)} onChange={(tree) => setAdv(encodeFilter(tree))} onClearAll={() => setAdv('')} />
        <span className="text-sm text-mute" data-testid="assignments-total">{t('assign.total', { count: total })}</span>
      </div>
      <StandardTable<Assignment> screen="assignments" testid="assignments-table" noun="items" cols={cols} rows={rows} rowId={(a) => a.id} rowTestId={(a) => `assignment-row-${a.user.employee_id}-${a.role.code}`}
        loading={list.isLoading} error={list.isError} onRetry={() => void list.refetch()} empty={t('assign.empty')} exportName="assignments"
        hasMore={list.hasNextPage} onMore={() => void list.fetchNextPage()} loadingMore={list.isFetchingNextPage} total={total} />
      {dlg === 'assign' && <AssignDialog open onClose={() => setDlg(null)} initialMode="role" initialRoleIds={[roleId]} />}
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
