import { AccessRequestsPanel } from '@/components/AccessRequestsPanel';
import { QueryFallback } from '@/components/States';
import { AccessRequestTexts } from '@/components/AccessRequestTexts';
import { UnopenableModulesNote } from '@/components/UnopenableModulesNote';
import { Copy, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalogue, useCreatePermissionDeny, useCreateProfile, usePermissionDecision, usePermissionDenies, usePicker, useProfiles, useReplaceProfile, useRevokePermissionDeny, useRoles, type PermissionDecision, type PermissionDeny } from '@/api/admin';
import type { PermissionProfile, PermissionProfileInput } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { Tip } from '@/components/Tip';
import { profilePreviewOn } from '@/lib/profilePreview';
import { columnFull, describeGrants, filterRows, grantDiff, grantKey, rowFull, setColumn, setRow, startFrom } from '@/lib/profileGrid';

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
          <select className="input mt-1 font-normal" data-testid="profile-start-from" value={base} onChange={(e) => setBase(e.target.value)}>
            <option value="">{t('profiles.start_none')}</option>{(profiles.data ?? []).filter((p) => p.id !== profile?.id).map((p) => <option key={p.id} value={p.id}>{(i18n.language === 'ar' && p.name_ar) || p.name_en}</option>)}
          </select></label>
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


/**
 * ARCH46-43: why is this access allowed or denied? One decision from
 * GET /permissions/decision, judged by the declared precedence (system admin, explicit deny,
 * delegation, project scope, region scope, role/profile grant, default deny), shown with its
 * ordered trace. Your own trace always; another person's only as a System Admin (the server
 * decides). Below it, the explicit denies themselves: list, create and revoke, System Admin
 * only, reason + step-up + audit on the server. Nothing here grants access by itself.
 */
function PermissionDecisionPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const cat = useCatalogue();
  const decide = usePermissionDecision();
  const [moduleKey, setModuleKey] = useState('');
  const [action, setAction] = useState('view');
  const [userQ, setUserQ] = useState('');
  const [userId, setUserId] = useState('');
  const picker = usePicker(userQ);
  const [result, setResult] = useState<PermissionDecision | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [deniesOpen, setDeniesOpen] = useState(false);
  const denies = usePermissionDenies(deniesOpen);
  const createDeny = useCreatePermissionDeny();
  const revokeDeny = useRevokePermissionDeny();
  const [denyDlg, setDenyDlg] = useState<null | 'new' | PermissionDeny>(null);
  const [denyUserQ, setDenyUserQ] = useState('');
  const [denyUserId, setDenyUserId] = useState('');
  const denyPicker = usePicker(denyUserQ);
  const [denyModule, setDenyModule] = useState('*');
  const [denyAction, setDenyAction] = useState('view');
  const [denyValidTo, setDenyValidTo] = useState('');
  const [denyErr, setDenyErr] = useState<string | null>(null);
  const modules = cat.data?.modules ?? [];
  const actions = cat.data?.actions ?? [];
  const precedence = result?.precedence ?? cat.data?.precedence ?? [];
  const stepLabel = (step: string) => {
    const label = t(`profiles.decision_step.${step}`);
    return label === `profiles.decision_step.${step}` ? step : label;
  };
  const check = () => {
    if (!moduleKey) return;
    setErr(null);
    decide.mutate({ module_key: moduleKey, action, ...(userId ? { user_id: userId } : {}) }, {
      onSuccess: (r) => setResult(r),
      onError: (e) => { setResult(null); setErr(errText(e, t)); },
    });
  };
  const submitDeny = (reason: string) => {
    setDenyErr(null);
    if (denyDlg === 'new') {
      if (!denyUserId) return;
      createDeny.mutate({ user_id: denyUserId, module_key: denyModule, action: denyAction, ...(denyValidTo ? { valid_to: new Date(denyValidTo).toISOString() } : {}), reason }, {
        onSuccess: () => { toast(t('profiles.denies_saved')); setDenyDlg(null); },
        onError: (e) => setDenyErr(errText(e, t)),
      });
    } else if (denyDlg) {
      revokeDeny.mutate({ id: denyDlg.id, reason }, {
        onSuccess: () => { toast(t('profiles.denies_revoked')); setDenyDlg(null); },
        onError: (e) => setDenyErr(errText(e, t)),
      });
    }
  };
  return (
    <section className="card mb-4 p-4" data-testid="permission-decision">
      <h3 className="font-bold">{t('profiles.decision_title')}</h3>
      <p className="mt-1 text-sm text-mute">{t('profiles.decision_note')}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-4">
        <label className="block text-sm font-semibold">{t('profiles.decision_module')}
          <select className="input mt-1 font-normal" data-testid="decision-module" value={moduleKey} onChange={(e) => setModuleKey(e.target.value)}>
            <option value="">{t('accessReq.choose')}</option>
            {modules.map((m) => <option key={m.key} value={m.key}>{m.name_en}</option>)}
          </select></label>
        <label className="block text-sm font-semibold">{t('profiles.decision_action')}
          <select className="input mt-1 font-normal" data-testid="decision-action" value={action} onChange={(e) => setAction(e.target.value)}>
            {actions.map((a) => <option key={a} value={a}>{t(`profiles.action.${a}`)}</option>)}
          </select></label>
        <label className="block text-sm font-semibold">{t('profiles.decision_user')}
          <input className="input mt-1 font-normal" data-testid="decision-user-search" placeholder={t('profiles.decision_user_search')}
            value={userQ} onChange={(e) => { setUserQ(e.target.value); setUserId(''); }} />
          {(picker.data ?? []).length > 0 && !userId && (
            <select className="input mt-1 font-normal" data-testid="decision-user" value={userId} onChange={(e) => setUserId(e.target.value)}>
              <option value="">{t('accessReq.choose')}</option>
              {(picker.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.display_name}{u.employee_id ? ` (${u.employee_id})` : ''}</option>)}
            </select>)}</label>
        <div className="flex items-end">
          <button type="button" className="btn btn-accent" data-testid="decision-check" disabled={!moduleKey || decide.isPending} onClick={check}>{t('profiles.decision_check')}</button>
        </div>
      </div>
      {err && <p role="alert" className="mt-2 text-sm text-lateInk" data-testid="decision-error">{err}</p>}
      {result && (
        <div className="mt-3 text-sm" data-testid="decision-result" role="status">
          <p><span className={`chip ${result.allowed ? 'bg-doneBg text-doneInk' : 'bg-lockBg text-lockInk'}`}>{result.allowed ? t('profiles.decision_allowed') : t('profiles.decision_denied')}</span>
            {' '}{t('profiles.decision_by')}: <b>{stepLabel(result.decided_by)}</b>
            {' '}<span className="mono" dir="ltr">{result.module} / {result.action}</span></p>
          <p className="mt-2 font-semibold">{t('profiles.decision_trace')}</p>
          <ol className="list-decimal ps-5">
            {result.trace.map((row, i) => <li key={i}>{stepLabel(row.step)} — {t(`profiles.decision_effect.${row.effect}`)}</li>)}
          </ol>
        </div>
      )}
      {precedence.length > 0 && (
        <p className="mt-3 text-xs text-mute" data-testid="decision-precedence">
          {t('profiles.decision_precedence')}: {precedence.map(stepLabel).join(' ← ')}
        </p>
      )}
      <div className="mt-4 border-t border-line pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="font-semibold">{t('profiles.denies_title')}</h4>
          <button type="button" className="btn" data-testid="denies-toggle" onClick={() => setDeniesOpen((v) => !v)}>
            {deniesOpen ? t('profiles.denies_close') : t('profiles.denies_open')}
          </button>
          {deniesOpen && <button type="button" className="btn btn-accent" data-testid="deny-new" onClick={() => { setDenyDlg('new'); setDenyErr(null); }}>{t('profiles.denies_new')}</button>}
        </div>
        {deniesOpen && (
          <>
            <p className="mt-1 text-sm text-mute">{t('profiles.denies_note')}</p>
            {denies.isError && <p role="alert" className="mt-2 text-sm text-lateInk" data-testid="denies-error">{errText(denies.error, t)}</p>}
            <ul className="mt-2 space-y-1 text-sm" data-testid="denies-list">
              {(denies.data ?? []).map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-2" data-testid={`deny-row-${d.id}`}>
                  <span className={`chip ${d.active ? 'bg-lockBg text-lockInk' : 'bg-doneBg text-doneInk'}`}>{d.active ? t('profiles.denies_active') : t('profiles.denies_ended')}</span>
                  <span>{d.user_name}</span>
                  <span className="mono" dir="ltr">{d.module_key === '*' ? t('profiles.denies_all_modules') : d.module_key} / {t(`profiles.action.${d.action}`)}</span>
                  <span className="text-mute">{d.reason}</span>
                  {d.active && <button type="button" className="btn" data-testid={`deny-revoke-${d.id}`} onClick={() => { setDenyDlg(d); setDenyErr(null); }}>{t('profiles.denies_revoke')}</button>}
                </li>
              ))}
              {denies.isSuccess && !(denies.data ?? []).length && <li className="text-mute" data-testid="denies-empty">{t('profiles.denies_empty')}</li>}
            </ul>
          </>
        )}
      </div>
      {denyDlg && (
        <FormDialog open onClose={() => setDenyDlg(null)} testid="deny-dialog"
          title={denyDlg === 'new' ? t('profiles.denies_new') : t('profiles.denies_revoke')}
          disabled={denyDlg === 'new' && !denyUserId} busy={createDeny.isPending || revokeDeny.isPending}
          error={denyErr} onSubmit={submitDeny}>
          {denyDlg === 'new' ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block text-sm font-semibold">{t('profiles.denies_user')}
                <input className="input mt-1 font-normal" data-testid="deny-user-search" placeholder={t('profiles.decision_user_search')}
                  value={denyUserQ} onChange={(e) => { setDenyUserQ(e.target.value); setDenyUserId(''); }} />
                {(denyPicker.data ?? []).length > 0 && !denyUserId && (
                  <select className="input mt-1 font-normal" data-testid="deny-user" value={denyUserId} onChange={(e) => setDenyUserId(e.target.value)}>
                    <option value="">{t('accessReq.choose')}</option>
                    {(denyPicker.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.display_name}{u.employee_id ? ` (${u.employee_id})` : ''}</option>)}
                  </select>)}</label>
              <label className="block text-sm font-semibold">{t('profiles.decision_module')}
                <select className="input mt-1 font-normal" data-testid="deny-module" value={denyModule} onChange={(e) => setDenyModule(e.target.value)}>
                  <option value="*">{t('profiles.denies_all_modules')}</option>
                  {modules.map((m) => <option key={m.key} value={m.key}>{m.name_en}</option>)}
                </select></label>
              <label className="block text-sm font-semibold">{t('profiles.decision_action')}
                <select className="input mt-1 font-normal" data-testid="deny-action" value={denyAction} onChange={(e) => setDenyAction(e.target.value)}>
                  {actions.map((a) => <option key={a} value={a}>{t(`profiles.action.${a}`)}</option>)}
                </select></label>
              <label className="block text-sm font-semibold">{t('profiles.denies_valid_to')}
                <input type="date" className="input mt-1 font-normal" data-testid="deny-valid-to" value={denyValidTo} onChange={(e) => setDenyValidTo(e.target.value)} /></label>
            </div>
          ) : (
            <p className="text-sm">{denyDlg.user_name} — <span className="mono" dir="ltr">{denyDlg.module_key} / {denyDlg.action}</span></p>
          )}
        </FormDialog>
      )}
    </section>
  );
}

export function Profiles() {
  const { t, i18n } = useTranslation();
  const [all, setAll] = useState(false);
  const list = useProfiles(all);
  const [copy, setCopy] = useState<PermissionProfile | null>(null);
  const [dlg, setDlg] = useState<null | 'new' | PermissionProfile>(null);
  return (
    <div data-testid="page-profiles">
      <AccessRequestsPanel />
      <AccessRequestTexts />
      <UnopenableModulesNote />
      <PermissionDecisionPanel />
      <div className="mb-4 flex items-center gap-3">
        <div className="me-auto"><h2 className="text-lg font-bold">{t('profiles.title')}</h2><p className="text-mute">{t('profiles.subtitle')}</p></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="profiles-inactive" checked={all} onChange={(e) => setAll(e.target.checked)} />{t('profiles.include_inactive')}</label>
        <button className="btn btn-accent" data-testid="profile-new" onClick={() => setDlg('new')}><Plus size={16} />{t('profiles.new')}</button>
      </div>
      <div className="card overflow-x-auto"><table className="w-full text-sm">
        <thead className="border-b border-line bg-card2 text-mute"><tr><th className="p-2 text-start">{t('roles.name')}</th><th className="p-2 text-start">{t('profiles.code')}</th><th className="p-2 text-start">{t('profiles.grants')}</th><th className="p-2 text-start">{t('profiles.assignments')}</th><th className="p-2 text-start">{t('users.status')}</th><th className="p-2" /></tr></thead>
        <tbody data-testid="profiles-list">
          {(list.data ?? []).map((p) => (
            <tr key={p.id} className="border-b border-line" data-testid={`profile-row-${p.code}`}>
              <td className="p-2 font-semibold">{(i18n.language === 'ar' && p.name_ar) || p.name_en}{p.description && <div className="text-xs font-normal text-mute">{p.description}</div>}</td>
              <td className="mono p-2 text-xs" dir="ltr">{p.code}</td>
              <td className="p-2">{t('profiles.n_grants', { count: p.grants.length })}</td>
              <td className="p-2">{p.assignment_count ?? 0}</td>
              <td className="p-2"><span className={`chip ${p.is_active ? 'bg-doneBg text-doneInk' : 'bg-lockBg text-lockInk'}`}>{p.is_active ? t('profiles.active') : t('profiles.inactive')}</span></td>
              <td className="p-2 text-end"><button className="btn" data-testid={`profile-edit-${p.code}`} onClick={() => setDlg(p)}>{t('common.edit')}</button> <Tip text={t('roles.duplicate_tip')}><button type="button" className="btn px-2" data-testid={`profile-copy-${p.code}`} aria-label={`${t('roles.duplicate')} ${(i18n.language === 'ar' && p.name_ar) || p.name_en}`} onClick={() => setCopy(p)}><Copy size={14} aria-hidden /></button></Tip></td>
            </tr>
          ))}
          {!list.data && <tr><td colSpan={6} className="p-2"><QueryFallback queries={[list]} testid="profiles-loading" /></td></tr>}
          {list.isSuccess && !(list.data ?? []).length && <tr><td colSpan={6} className="p-6 text-center text-mute" data-testid="profiles-empty">{t('profiles.empty')}</td></tr>}
        </tbody>
      </table></div>
      {copy && <ProfileForm key={`copy-${copy.id}`} from={copy} onClose={() => setCopy(null)} />}
      {dlg && <ProfileForm key={dlg === 'new' ? 'new' : dlg.id} profile={dlg === 'new' ? undefined : dlg} onClose={() => setDlg(null)} />}
    </div>
  );
}
