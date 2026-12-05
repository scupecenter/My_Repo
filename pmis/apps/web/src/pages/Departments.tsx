import { Building2, Pencil, Power } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useCreateDepartment, useDepartments, useUpdateDepartment } from '@/api/msg';
import type { Department } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { useToast } from '@/components/Toast';
import { isAdmin } from '@/lib/perm';

type Act = { kind: 'create' } | { kind: 'edit'; dept: Department } | { kind: 'toggle'; dept: Department };
const CODE = /^[A-Za-z0-9_]{2,20}$/;

function DeptDialog({ act, onClose }: { act: Act; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const create = useCreateDepartment(), update = useUpdateDepartment();
  const d = act.kind === 'create' ? null : act.dept;
  const [code, setCode] = useState(d?.code ?? '');
  const [en, setEn] = useState(d?.name_en ?? '');
  const [ar, setAr] = useState(d?.name_ar ?? '');
  const m = act.kind === 'create' ? create : update;
  const toggle = act.kind === 'toggle';
  const bad = !toggle && (!CODE.test(code) || !en.trim());
  const done = { onSuccess: () => { toast(t(`dept.done_${act.kind}`)); onClose(); } };
  return (
    <FormDialog open onClose={onClose} testid="dept-dialog" busy={m.isPending} disabled={bad} error={m.isError ? errText(m.error, t) : null}
      title={toggle ? t(d!.is_active ? 'dept.deactivate_title' : 'dept.activate_title', { name: d!.name_en }) : t(act.kind === 'create' ? 'dept.new' : 'dept.edit')}
      submitLabel={toggle ? t(d!.is_active ? 'dept.deactivate' : 'dept.activate') : undefined}
      onSubmit={(reason) => {
        const base = { code: (d?.code ?? code).trim(), name_en: (d?.name_en ?? en).trim(), name_ar: (d?.name_ar ?? ar.trim()) || null, reason };
        if (act.kind === 'create') create.mutate({ code: code.trim(), name_en: en.trim(), name_ar: ar.trim() || null, reason }, done);
        else if (act.kind === 'edit') update.mutate({ dept: act.dept, patch: { code: code.trim(), name_en: en.trim(), name_ar: ar.trim() || null, reason } }, done);
        else update.mutate({ dept: act.dept, patch: { ...base, is_active: !act.dept.is_active } }, done);
      }}>
      {toggle ? <p className="rounded-md bg-card2 p-2 text-sm text-mute" data-testid="dept-toggle-note">{t(d!.is_active ? 'dept.deactivate_note' : 'dept.activate_note')}</p> : (
        <>
          <label className="block text-sm font-semibold">{t('dept.code')}<input className="input mono mt-1 font-normal" dir="ltr" data-testid="dept-code" maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} aria-invalid={!!code && !CODE.test(code)} /><span className="text-xs font-normal text-mute">{t('dept.code_hint')}</span></label>
          <label className="block text-sm font-semibold">{t('dept.name_en')}<input className="input mt-1 font-normal" dir="ltr" data-testid="dept-name-en" maxLength={120} value={en} onChange={(e) => setEn(e.target.value)} /></label>
          <label className="block text-sm font-semibold">{t('dept.name_ar')}<input className="input mt-1 font-normal" dir="rtl" data-testid="dept-name-ar" maxLength={120} value={ar} onChange={(e) => setAr(e.target.value)} /></label>
        </>
      )}
    </FormDialog>
  );
}

/** The "Departments" sub-tab of Users: the admin-managed list that people are placed in. */
export function Departments() {
  const { t, i18n } = useTranslation();
  const me = useMe(true);
  const q = useDepartments(true);
  const [act, setAct] = useState<Act | null>(null);
  const canEdit = isAdmin(me.data) || !!me.data?.effective.grants.some((g) => (g.action as string) === 'edit' && ['users', 'admin.users'].includes(g.module_key as string));
  const items = q.data ?? [];
  const dname = (d: Department) => (i18n.language === 'ar' && d.name_ar) || d.name_en;
  const cols: StdCol<Department>[] = [
    { id: 'code', label: t('dept.code'), w: 140, min: 80, cell: (d) => <span className="mono" dir="ltr">{d.code}</span>, text: (d) => d.code },
    { id: 'name', label: t('dept.name'), w: 280, min: 120, multi: true, cell: (d) => <>{dname(d)}{i18n.language === 'ar' ? (d.name_ar ? <span className="ms-2 text-xs text-mute" dir="ltr">{d.name_en}</span> : null) : (d.name_ar ? <span className="ms-2 text-xs text-mute" dir="rtl">{d.name_ar}</span> : null)}</>, text: (d) => `${d.name_en} ${d.name_ar ?? ''}` },
    { id: 'members', label: t('dept.members'), w: 110, min: 70, cell: (d) => <span data-testid={`dept-members-${d.code}`}>{d.member_count ?? 0}</span>, text: (d) => String(d.member_count ?? 0) },
    { id: 'status', label: t('users.status'), w: 130, min: 80, cell: (d) => <span className={`chip ${d.is_active ? 'bg-doneBg text-doneInk' : 'bg-lockBg text-lockInk'}`} data-testid={`dept-status-${d.code}`}>{t(d.is_active ? 'dept.active' : 'dept.inactive')}</span>, text: (d) => t(d.is_active ? 'dept.active' : 'dept.inactive') },
    { id: 'actions', label: '', w: 300, min: 140, multi: true, action: true, text: () => '', cell: (d) => canEdit ? (
      <span className="inline-flex gap-1">
        <button className="btn" data-testid={`dept-edit-${d.code}`} onClick={() => setAct({ kind: 'edit', dept: d })}><Pencil size={14} />{t('common.edit')}</button>
        <button className="btn" data-testid={`dept-toggle-${d.code}`} onClick={() => setAct({ kind: 'toggle', dept: d })}><Power size={14} />{t(d.is_active ? 'dept.deactivate' : 'dept.activate')}</button>
      </span>) : null },
  ];
  return (
    <div data-testid="page-departments" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="me-auto text-mute">{t('dept.subtitle')}</p>
        {canEdit && <button className="btn btn-accent" data-testid="dept-new" onClick={() => setAct({ kind: 'create' })}><Building2 size={16} />{t('dept.new')}</button>}
      </div>
      <StandardTable<Department> screen="users-departments" testid="dept" noun="items" cols={cols} rows={items} rowId={(d) => d.id} rowTestId={(d) => `dept-row-${d.code}`}
        loading={q.isLoading} empty={t('dept.empty')} exportName="departments" />
      {act && <DeptDialog act={act} onClose={() => setAct(null)} />}
    </div>
  );
}
