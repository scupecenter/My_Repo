import { Select } from '@/components/Select';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAccessRequests, useCatalogue, useDecideAccessRequest, useProfiles, useReplaceProfile, type AccessRequest } from '@/api/admin';
import type { PermissionProfileInput } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/Select';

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
  const [dlg, setDlg] = useState<null | { req: AccessRequest; kind: 'approve' | 'decline' }>(null);
  const [profileId, setProfileId] = useState('');
  const [moduleKey, setModuleKey] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const items = q.data ?? [];
  if (items.length === 0) return null;
  const open = (req: AccessRequest, kind: 'approve' | 'decline') => { setDlg({ req, kind }); setProfileId(''); setModuleKey(req.module_key ?? ''); setErr(null); };
  const close = () => setDlg(null);
  const finish = (req: AccessRequest, status: 'granted' | 'declined', reason: string, profile?: string) =>
    decide.mutate({ id: req.id, status, ...(profile ? { profile_id: profile } : {}), reason }, { onSuccess: () => { toast(t('accessReq.decided')); close(); }, onError: (e) => setErr(errText(e, t)) });
  const submit = (reason: string) => {
    if (!dlg) return;
    if (dlg.kind === 'decline') return finish(dlg.req, 'declined', reason);
    const profile = profiles.data?.find((p) => p.id === profileId);
    if (!profile || !moduleKey) return;
    const has = profile.grants.some((g) => g.module_key === moduleKey && g.action === 'view');
    const body: PermissionProfileInput = {
      code: profile.code, name_en: profile.name_en, ...(profile.name_ar ? { name_ar: profile.name_ar } : {}), ...(profile.description ? { description: profile.description } : {}), is_active: profile.is_active,
      grants: has ? profile.grants.map((g) => ({ module_key: g.module_key, action: g.action })) as PermissionProfileInput['grants'] : [...profile.grants.map((g) => ({ module_key: g.module_key, action: g.action })), { module_key: moduleKey, action: 'view' }] as PermissionProfileInput['grants'],
      field_rules: (profile.field_rules ?? []).map((r) => ({ field_id: r.field_id, access: r.access })),
      reason,
    };
    replace.mutate({ profile, body }, { onSuccess: () => finish(dlg.req, 'granted', reason, profile.id), onError: (e) => setErr(errText(e, t)) });
  };
  return (
    <section className="chip mb-4 block bg-openBg text-openInk" data-testid="access-requests">
      <p className="font-semibold">{t('accessReq.title', { n: items.length })}</p>
      <ul className="space-y-1">{items.map((r) => (
        <li key={r.id} data-testid={`access-request-${r.id}`} className="flex flex-wrap items-center gap-2">
          <span>{r.user_name}: <span className="mono" dir="ltr">{r.area}</span></span>
          <button type="button" className="btn" data-testid={`access-approve-${r.id}`} onClick={() => open(r, 'approve')}>{t('accessReq.approve')}</button>
          <button type="button" className="btn" data-testid={`access-decline-${r.id}`} onClick={() => open(r, 'decline')}>{t('accessReq.decline')}</button>
        </li>
      ))}</ul>
      {dlg && (
        <FormDialog open onClose={close} testid="access-dialog" title={t(dlg.kind === 'approve' ? 'accessReq.approve_title' : 'accessReq.decline_title', { name: dlg.req.user_name })}
          disabled={dlg.kind === 'approve' && (!profileId || !moduleKey)} busy={replace.isPending || decide.isPending} error={err} onSubmit={submit}>
          <p className="text-sm">{dlg.req.area}</p>
          {dlg.kind === 'approve' && (
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block text-sm font-semibold">{t('accessReq.profile')}
                <Select className="input mt-1 font-normal" data-testid="access-profile" value={profileId} onChange={(e) => setProfileId(e.target.value)}>
                  <option value="">{t('accessReq.choose')}</option>
                  {(profiles.data ?? []).filter((p) => p.is_active).map((p) => <option key={p.id} value={p.id}>{p.name_en}</option>)}
                </Select></label>
              <label className="block text-sm font-semibold">{t('accessReq.module')}
                <Select className="input mt-1 font-normal" data-testid="access-module" value={moduleKey} onChange={(e) => setModuleKey(e.target.value)}>
                  <option value="">{t('accessReq.choose')}</option>
                  {(cat.data?.modules ?? []).filter((m) => (m.actions ?? []).includes('view' as never)).map((m) => <option key={m.key} value={m.key}>{m.name_en}</option>)}
                </Select></label>
            </div>
          )}
        </FormDialog>
      )}
    </section>
  );
}
