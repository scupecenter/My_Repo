import { AccessRequestsPanel } from '@/components/AccessRequestsPanel';
import { QueryFallback } from '@/components/States';
import { AccessRequestTexts } from '@/components/AccessRequestTexts';
import { UnopenableModulesNote } from '@/components/UnopenableModulesNote';
import { Copy, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalogue, useCreateProfile, useDeleteProfile, useProfileImpact, useProfiles, useReplaceProfile, useRoles } from '@/api/admin';
import type { PermissionProfile, PermissionProfileInput } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { Tip } from '@/components/Tip';
import { profilePreviewOn } from '@/lib/profilePreview';
import { columnFull, describeGrants, filterRows, grantDiff, grantKey, rowFull, setColumn, setRow, startFrom } from '@/lib/profileGrid';
import { Select } from '@/components/ui/Select';

const gk = grantKey;

/** Editor: code, names, and the module x action grid from the server catalogue. Field rules are kept as they are (sent back unchanged on save). */
/** `from`: duplicate (N-046): a new profile prefilled with this one's grants and field rules, saved through the same create path and checks. */
function ProfileForm({ profile, from, onClose }: { profile?: PermissionProfile; from?: PermissionProfile; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const cat = useCatalogue();
  const create = useCreateProfile(), replace = useReplaceProfile();
  const src = profile ?? from;
  const [code, setCode] = useState(profile?.code ?? (from ? `${from.code}_COPY`.slice(0, 41) : '')), [en, setEn] = useState(profile?.name_en ?? (from ? `${t('roles.copy_of')} ${from.name_en}` : '')), [ar, setAr] = useState(profile?.name_ar ?? (from?.name_ar ? `${t('roles.copy_of', { lng: 'ar' })} ${from.name_ar}` : ''));
  const [desc, setDesc] = useState(src?.description ?? ''), [active, setActive] = useState(from ? false : (profile?.is_active ?? true));
  const [on, setOn] = useState(() => new Set((src?.grants ?? []).map((g) => gk(g.module_key, g.action))));
  const [search, setSearch] = useState(''), [base, setBase] = useState('');
  const profiles = useProfiles(true), roles = useRoles();
  const startOn = useState(() => new Set((profile?.grants ?? []).map((g) => gk(g.module_key, g.action))))[0];
  const [seen, setSeen] = useState(false);
  const m = profile ? replace : create;
  // The seeded profiles predate the code pattern, so it is checked on create only.
  const bad0 = en.trim().length < 1 || (!profile && !/^[A-Z][A-Z0-9_]{1,40}$/.test(code));
  const actions = cat.data?.actions ?? [];
  const affected = profile?.assignment_count ?? 0;
  const needSeen = !!profile && affected > 0 && profilePreviewOn();
  const modules = (cat.data?.modules ?? []).flatMap((mod) => [{ key: mod.key, name: (i18n.language === 'ar' && mod.name_ar) || mod.name_en, allowed: mod.actions ?? [], sub: false }, ...(mod.screens ?? []).map((s) => ({ key: s.key ?? '', name: (i18n.language === 'ar' && s.name_ar) || s.name_en || '', allowed: mod.actions ?? [], sub: true }))]);
  const gridRows = modules.map((x) => ({ key: x.key, name: x.name, allowed: x.allowed }));
  const shown = filterRows(gridRows, search);
  const diff = grantDiff(startOn, on);
  const usedBy = profile ? (roles.data ?? []).filter((r) => r.default_profile_id === profile.id) : [];
  const toggle = (k: string, v: boolean) => setOn((p) => { const n = new Set(p); if (v) n.add(k); else n.delete(k); return n; });
  const diffNow = grantDiff(startOn, on), changed = diffNow.added.length + diffNow.removed.length > 0;
  const bad = bad0 || (needSeen && changed && !seen);
  const done = () => { toast(t('profiles.saved')); onClose(); };
  return (
    <FormDialog open onClose={onClose} testid="profile-dialog" wide title={profile ? t('profiles.edit') : from ? t('roles.duplicate_title', { name: from.name_en }) : t('profiles.new')} disabled={bad} busy={m.isPending} error={m.isError ? errText(m.error, t) : null}
      onSubmit={(reason) => {
        const body: PermissionProfileInput = {
          code, name_en: en.trim(), ...(ar.trim() ? { name_ar: ar.trim() } : {}), ...(desc.trim() ? { description: desc.trim() } : {}), is_active: active,
          grants: [...on].map((k) => { const [module_key, action] = k.split('\u0000'); return { module_key, action } as PermissionProfileInput['grants'][number]; }),
          field_rules: (src?.field_rules ?? []).map((r) => ({ field_id: r.field_id, access: r.access })),
          reason,
        };
        if (profile) replace.mutate({ profile, body }, { onSuccess: done });
        else create.mutate(body, { onSuccess: done });
      }}>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm font-semibold">{t('profiles.code')}<input className="input mono mt-1 font-normal" data-testid="profile-code" dir="ltr" disabled={!!profile} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} /></label>
        <label className="block text-sm font-semibold">{t('profiles.name_en')}<input className="input mt-1 font-normal" data-testid="profile-name-en" value={en} onChange={(e) => setEn(e.target.value)} /></label>
        <label className="block text-sm font-semibold">{t('profiles.name_ar')}<input className="input mt-1 font-normal" data-testid="profile-name-ar" dir="rtl" value={ar} onChange={(e) => setAr(e.target.value)} /></label>
      </div>
      <label className="block text-sm font-semibold">{t('profiles.description')}<textarea className="input mt-1 font-normal" data-testid="profile-desc" value={desc} onChange={(e) => setDesc(e.target.value)} /></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="profile-active" checked={active} onChange={(e) => setActive(e.target.checked)} />{t('profiles.active')}</label>
      {!!profile?.field_rules?.length && <p className="text-sm text-mute" data-testid="profile-field-rules">{t('profiles.field_rules', { count: profile.field_rules.length })}</p>}
      {profile && <p className="text-sm text-mute" data-testid="profile-used-by">{t('profiles.used_by', { count: usedBy.length })} {usedBy.length > 0 && <Link className="text-accentText underline" to="/admin/roles" data-testid="profile-used-by-link">{t('profiles.used_by_open')}</Link>}</p>}
      <div className="flex flex-wrap items-end gap-2" data-testid="profile-grid-tools">
        <label className="text-sm font-semibold">{t('profiles.grid_search')}<input className="input mt-1 font-normal" data-testid="profile-grid-search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
        <label className="text-sm font-semibold">{t('profiles.start_from')}
          <Select className="input mt-1 font-normal" data-testid="profile-start-from" value={base} onChange={(e) => setBase(e.target.value)}>
            <option value="">{t('profiles.start_none')}</option>{(profiles.data ?? []).filter((p) => p.id !== profile?.id).map((p) => <option key={p.id} value={p.id}>{(i18n.language === 'ar' && p.name_ar) || p.name_en}</option>)}
          </Select></label>
        <button type="button" className="btn" data-testid="profile-start-apply" disabled={!base} onClick={() => { const p = (profiles.data ?? []).find((x) => x.id === base); if (p) setOn(startFrom(p.grants ?? [], gridRows)); }}>{t('profiles.start_apply')}</button>
      </div>
      <p className="text-xs text-mute" data-testid="profile-diff" role="status">{diff.added.length || diff.removed.length ? t('profiles.diff', { added: diff.added.length, removed: diff.removed.length }) : t('profiles.diff_none')}</p>
      {needSeen && changed && (
        <div className="rounded-md border border-warn/40 bg-warn/10 p-3 text-sm" data-testid="profile-preview">
          <p className="font-semibold">{t('profiles.preview_applies', { count: affected })}</p>
          {diffNow.added.length > 0 && <p className="mt-1"><b>{t('profiles.preview_added')}</b> {describeGrants(diffNow.added, gridRows, (a) => t(`profiles.action.${a}`)).join('; ')}</p>}
          {diffNow.removed.length > 0 && <p className="mt-1"><b>{t('profiles.preview_removed')}</b> {describeGrants(diffNow.removed, gridRows, (a) => t(`profiles.action.${a}`)).join('; ')}</p>}
          <label className="mt-2 flex items-center gap-2"><input type="checkbox" data-testid="profile-preview-seen" checked={seen} onChange={(e) => setSeen(e.target.checked)} />{t('profiles.preview_seen')}</label>
        </div>
      )}
      <div className="card max-h-72 overflow-auto" data-testid="profile-grid" role="region" aria-label={t('profiles.grants')}>
        <table className="w-full text-xs">
          <caption className="sr-only">{t('profiles.title')}</caption>
          <thead className="sticky top-0 bg-card2 text-mute"><tr><th className="p-1.5 text-start">{t('profiles.module')}</th><th className="p-1.5 text-center font-semibold">{t('profiles.row_all')}</th>{actions.map((a) => <th key={a} className="p-1.5 text-center font-semibold">{t(`profiles.action.${a}`)}<input type="checkbox" className="ms-1" data-testid={`grant-col-${a}`} aria-label={`${t('profiles.col_all')} ${t(`profiles.action.${a}`)}`} checked={columnFull(on, shown, a)} onChange={(e) => setOn((p) => setColumn(p, shown, a, e.target.checked))} /></th>)}</tr></thead>
          <tbody>
            {modules.filter((mod) => shown.some((x) => x.key === mod.key)).map((mod) => (
              <tr key={mod.key} className="border-t border-line">
                <td className={`p-1.5 ${mod.sub ? 'ps-5 text-mute' : 'font-semibold'}`}>{mod.name} <span className="mono text-mute" dir="ltr">{mod.key}</span></td>
                <td className="p-1.5 text-center"><input type="checkbox" data-testid={`grant-row-${mod.key}`} aria-label={`${mod.name} ${t('profiles.row_all')}`} checked={rowFull(on, { key: mod.key, name: mod.name, allowed: mod.allowed })} onChange={(e) => setOn((p) => setRow(p, { key: mod.key, name: mod.name, allowed: mod.allowed }, e.target.checked))} /></td>
                {actions.map((a) => (
                  <td key={a} className="p-1.5 text-center">
                    {mod.allowed.includes(a) && <input type="checkbox" data-testid={`grant-${mod.key}-${a}`} aria-label={`${mod.name} ${t(`profiles.action.${a}`)}`} checked={on.has(gk(mod.key, a))} onChange={(e) => toggle(gk(mod.key, a), e.target.checked)} />}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </FormDialog>
  );
}

export function Profiles() {
  const { t, i18n } = useTranslation();
  const [all, setAll] = useState(false);
  const list = useProfiles(all);
  const [copy, setCopy] = useState<PermissionProfile | null>(null);
  const [impact, setImpact] = useState<PermissionProfile | null>(null);
  const [dlg, setDlg] = useState<null | 'new' | PermissionProfile>(null);
  return (
    <div data-testid="page-profiles">
      <AccessRequestsPanel />
      <AccessRequestTexts />
      <UnopenableModulesNote />
      <div className="mb-4 flex items-center gap-3">
        <div className="me-auto"><h2 className="text-lg font-bold">{t('profiles.title')}</h2><p className="text-mute">{t('profiles.subtitle')}</p></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="profiles-inactive" checked={all} onChange={(e) => setAll(e.target.checked)} />{t('profiles.include_inactive')}</label>
        <button type="button" className="btn btn-accent" data-testid="profile-new" onClick={() => setDlg('new')}><Plus size={16} />{t('profiles.new')}</button>
      </div>
      <div className="card overflow-x-auto"><table className="w-full text-sm">
          <caption className="sr-only">{t('profiles.title')}</caption>
        <thead className="border-b border-line bg-card2 text-mute"><tr><th className="p-2 text-start">{t('roles.name')}</th><th className="p-2 text-start">{t('profiles.code')}</th><th className="p-2 text-start">{t('profiles.grants')}</th><th className="p-2 text-start">{t('profiles.assignments')}</th><th className="p-2 text-start">{t('users.status')}</th><th className="p-2" /></tr></thead>
        <tbody data-testid="profiles-list">
          {(list.data ?? []).map((p) => (
            <tr key={p.id} className="border-b border-line" data-testid={`profile-row-${p.code}`}>
              <td className="p-2 font-semibold">{(i18n.language === 'ar' && p.name_ar) || p.name_en}{p.description && <div className="text-xs font-normal text-mute">{p.description}</div>}</td>
              <td className="mono p-2 text-xs" dir="ltr">{p.code}</td>
              <td className="p-2">{t('profiles.n_grants', { count: p.grants.length })}</td>
              <td className="p-2">{p.assignment_count ?? 0}</td>
              <td className="p-2"><span className={`chip ${p.is_active ? 'bg-doneBg text-doneInk' : 'bg-lockBg text-lockInk'}`}>{p.is_active ? t('profiles.active') : t('profiles.inactive')}</span></td>
              <td className="p-2 text-end"><button className="btn" data-testid={`profile-impact-${p.code}`} onClick={() => setImpact(p)}>{t('profiles.impact')}</button> <button className="btn" data-testid={`profile-edit-${p.code}`} onClick={() => setDlg(p)}>{t('common.edit')}</button> <Tip text={t('roles.duplicate_tip')}><button type="button" className="btn px-2" data-testid={`profile-copy-${p.code}`} aria-label={`${t('roles.duplicate')} ${(i18n.language === 'ar' && p.name_ar) || p.name_en}`} onClick={() => setCopy(p)}><Copy size={14} aria-hidden /></button></Tip></td>
              <td className="p-2 text-end"><button type="button" className="btn" data-testid={`profile-edit-${p.code}`} onClick={() => setDlg(p)}>{t('common.edit')}</button> <Tip text={t('roles.duplicate_tip')}><button type="button" className="btn px-2" data-testid={`profile-copy-${p.code}`} aria-label={`${t('roles.duplicate')} ${(i18n.language === 'ar' && p.name_ar) || p.name_en}`} onClick={() => setCopy(p)}><Copy size={14} aria-hidden /></button></Tip></td>
            </tr>
          ))}
          {!list.data && <tr><td colSpan={6} className="p-2"><QueryFallback queries={[list]} testid="profiles-loading" /></td></tr>}
          {list.isSuccess && !(list.data ?? []).length && <tr><td colSpan={6} className="p-6 text-center text-mute" data-testid="profiles-empty">{t('profiles.empty')}</td></tr>}
        </tbody>
      </table></div>
      {impact && <ProfileImpactView profile={impact} onClose={() => setImpact(null)} />}
      {copy && <ProfileForm key={`copy-${copy.id}`} from={copy} onClose={() => setCopy(null)} />}
      {dlg && <ProfileForm key={dlg === 'new' ? 'new' : dlg.id} profile={dlg === 'new' ? undefined : dlg} onClose={() => setDlg(null)} />}
    </div>
  );
}

/** 12311: impact preview of a permission profile before delete/disable; delete is safe-only and needs a reason. */
function ProfileImpactView({ profile, onClose }: { profile: PermissionProfile; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useProfileImpact(profile.id);
  const del = useDeleteProfile();
  const [reason, setReason] = useState('');
  const d = q.data;
  return (
    <div className="card mt-4 space-y-2 p-4" data-testid="profile-impact">
      <div className="flex items-center gap-3">
        <h3 className="me-auto text-base font-bold">{t('profiles.impact_title', { name: (i18n.language === 'ar' && profile.name_ar) || profile.name_en })}</h3>
        <button type="button" className="btn" data-testid="profile-impact-close" onClick={onClose}>{t('roles.responsibilities_close')}</button>
      </div>
      {!d ? <QueryFallback queries={[q]} testid="profile-impact-loading" /> : (
        <>
          <p className="text-sm">{t('profiles.impact_counts', { grants: d.grants, roles: d.roles_default, active: d.active_assignments, users: d.users, rules: d.field_rules })}</p>
          <p className="text-sm text-mute">{d.can_delete ? t('profiles.impact_can_delete') : t('profiles.impact_cannot_delete')}</p>
          {d.can_delete && (
            <div className="flex items-center gap-2">
              <input className="input" data-testid="profile-delete-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('profiles.delete_reason')} />
              <button type="button" className="btn" data-testid="profile-delete" disabled={reason.trim().length < 3 || del.isPending}
                onClick={() => del.mutate({ id: profile.id, reason: reason.trim() }, { onSuccess: () => { toast(t('profiles.deleted')); onClose(); }, onError: (e) => toast(errText(e, t)) })}>
                {t('profiles.delete')}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
