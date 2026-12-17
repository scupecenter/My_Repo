import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAccessRequests, useCatalogue, useDecideAccessRequest, useEffectiveAccess, useProfiles, useReplaceProfile, type AccessRequest } from '@/api/admin';
import type { PermissionProfile, PermissionProfileInput } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryError } from './States';
import { useToast } from '@/components/Toast';

/** The body of the existing profile PUT with View on one module added (nothing else changes; a profile that has it already is sent as it is). */
export function profileWithView(profile: PermissionProfile, moduleKey: string, reason: string): PermissionProfileInput {
  const has = profile.grants.some((g) => g.module_key === moduleKey && g.action === 'view');
  const grants = profile.grants.map((g) => ({ module_key: g.module_key, action: g.action }));
  return {
    code: profile.code, name_en: profile.name_en, ...(profile.name_ar ? { name_ar: profile.name_ar } : {}), ...(profile.description ? { description: profile.description } : {}), is_active: profile.is_active,
    grants: (has ? grants : [...grants, { module_key: moduleKey, action: 'view' }]) as PermissionProfileInput['grants'],
    field_rules: (profile.field_rules ?? []).map((r) => ({ field_id: r.field_id, access: r.access })),
    reason,
  };
}

/**
 * N-045G: one click. View on the requested module goes to the profile the requester already holds (their active assignments name exactly one), through the same
 * profile PUT as Approve (step-up, reason, audit), then the decision is recorded. When the requester holds no profile or several, or the request names no module,
 * the dialog says so and Approve (with its choice of profile) is the way. A profile is shared: everyone who holds it gets the View, and the dialog says so.
 */
function GrantViewDialog({ req, profiles, onClose }: { req: AccessRequest; profiles: PermissionProfile[]; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const eff = useEffectiveAccess(req.user_id);
  const replace = useReplaceProfile();
  const decide = useDecideAccessRequest();
  const [err, setErr] = useState<string | null>(null);
  const held = new Set((eff.data?.assignments ?? []).filter((a) => a.is_active_now).flatMap((a) => a.profile_ids ?? []));
  const mine = profiles.filter((p) => held.has(p.id) && p.is_active);
  const target = mine.length === 1 ? mine[0]! : null;
  const moduleKey = req.module_key;
  const submit = (reason: string) => {
    if (!target || !moduleKey) return;
    replace.mutate({ profile: target, body: profileWithView(target, moduleKey, reason) }, {
      onSuccess: () => decide.mutate({ id: req.id, status: 'granted', profile_id: target.id, reason }, { onSuccess: () => { toast(t('accessReq.decided')); onClose(); }, onError: (e) => setErr(errText(e, t)) }),
      onError: (e) => setErr(errText(e, t)),
    });
  };
  return (
    <FormDialog open onClose={onClose} testid="access-grant-dialog" title={t('accessReq.grant_title', { name: req.user_name })}
      disabled={!target || !moduleKey || eff.isPending} busy={replace.isPending || decide.isPending} error={err} onSubmit={submit}>
      <p className="text-sm">{req.area}</p>
      {eff.isPending ? null : target && moduleKey
        ? <p className="text-sm" data-testid="access-grant-target">{t('accessReq.grant_note', { module: moduleKey, profile: target.name_en })}</p>
        : <p className="text-sm" role="alert" data-testid="access-grant-unresolved">{t('accessReq.grant_unresolved')}</p>}
    </FormDialog>
  );
}

/**
 * N-045 option B, admin side: the open access requests. Approve picks a profile and a module, adds View to that profile through the existing profile
 * PUT (reason, step-up, audit, nothing else changes), then records the decision. Decline only records it. No permission evaluation is touched here.
 */
export function AccessRequestsPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useAccessRequests(true);
  const profiles = useProfiles();
  const cat = useCatalogue();
  const replace = useReplaceProfile();
  const decide = useDecideAccessRequest();
  const [dlg, setDlg] = useState<null | { req: AccessRequest; kind: 'approve' | 'decline' | 'grant' }>(null);
  const [profileId, setProfileId] = useState('');
  const [moduleKey, setModuleKey] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const items = q.data ?? [];
  if (q.isError) return <QueryError error={q.error} onRetry={() => void q.refetch()} testid="access-requests-error" />;
  if (items.length === 0) return null;
  const open = (req: AccessRequest, kind: 'approve' | 'decline' | 'grant') => { setDlg({ req, kind }); setProfileId(''); setModuleKey(req.module_key ?? ''); setErr(null); };
  const close = () => setDlg(null);
  const finish = (req: AccessRequest, status: 'granted' | 'declined', reason: string, profile?: string) =>
    decide.mutate({ id: req.id, status, ...(profile ? { profile_id: profile } : {}), reason }, { onSuccess: () => { toast(t('accessReq.decided')); close(); }, onError: (e) => setErr(errText(e, t)) });
  const submit = (reason: string) => {
    if (!dlg) return;
    if (dlg.kind === 'decline') return finish(dlg.req, 'declined', reason);
    const profile = profiles.data?.find((p) => p.id === profileId);
    if (!profile || !moduleKey) return;
    const body = profileWithView(profile, moduleKey, reason);
    replace.mutate({ profile, body }, { onSuccess: () => finish(dlg.req, 'granted', reason, profile.id), onError: (e) => setErr(errText(e, t)) });
  };
  return (
    <section className="chip mb-4 block bg-openBg text-openInk" data-testid="access-requests">
      <p className="font-semibold">{t('accessReq.title', { n: items.length })}</p>
      <ul className="space-y-1">{items.map((r) => (
        <li key={r.id} data-testid={`access-request-${r.id}`} className="flex flex-wrap items-center gap-2">
          <span>{r.user_name}: <span className="mono" dir="ltr">{r.area}</span></span>
          {r.module_key && <button type="button" className="btn" data-testid={`access-grant-${r.id}`} onClick={() => open(r, 'grant')}>{t('accessReq.grant')}</button>}
          <button type="button" className="btn" data-testid={`access-approve-${r.id}`} onClick={() => open(r, 'approve')}>{t('accessReq.approve')}</button>
          <button type="button" className="btn" data-testid={`access-decline-${r.id}`} onClick={() => open(r, 'decline')}>{t('accessReq.decline')}</button>
        </li>
      ))}</ul>
      {dlg?.kind === 'grant' && <GrantViewDialog req={dlg.req} profiles={(profiles.data ?? [])} onClose={close} />}
      {dlg && dlg.kind !== 'grant' && (
        <FormDialog open onClose={close} testid="access-dialog" title={t(dlg.kind === 'approve' ? 'accessReq.approve_title' : 'accessReq.decline_title', { name: dlg.req.user_name })}
          disabled={dlg.kind === 'approve' && (!profileId || !moduleKey)} busy={replace.isPending || decide.isPending} error={err} onSubmit={submit}>
          <p className="text-sm">{dlg.req.area}</p>
          {dlg.kind === 'approve' && (
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block text-sm font-semibold">{t('accessReq.profile')}
                <select className="input mt-1 font-normal" data-testid="access-profile" value={profileId} onChange={(e) => setProfileId(e.target.value)}>
                  <option value="">{t('accessReq.choose')}</option>
                  {(profiles.data ?? []).filter((p) => p.is_active).map((p) => <option key={p.id} value={p.id}>{p.name_en}</option>)}
                </select></label>
              <label className="block text-sm font-semibold">{t('accessReq.module')}
                <select className="input mt-1 font-normal" data-testid="access-module" value={moduleKey} onChange={(e) => setModuleKey(e.target.value)}>
                  <option value="">{t('accessReq.choose')}</option>
                  {(cat.data?.modules ?? []).filter((m) => (m.actions ?? []).includes('view' as never)).map((m) => <option key={m.key} value={m.key}>{m.name_en}</option>)}
                </select></label>
            </div>
          )}
        </FormDialog>
      )}
    </section>
  );
}
