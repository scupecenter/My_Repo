import { useState } from 'react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useGrantTrustException, useKeyPurposes, useSaveTrustActivation, useSaveTrustPolicy, useSetKeyPurposeStatus, useSetSignoffSetting, useSignoffSetting, useAnchorTrustChain, useTestTrustActivation, useTrustPolicy, useWipeTrustActivation, type SignoffCorner, type SignoffPage, type SignoffPublic } from '@/api/signoff';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings, Documents (migration 1453, contract 0.15.1453): electronic sign-off of documents. A switch, off by default, the number of
 * sign-off levels (1 or 2, capped per document by the approval levels of its task) and where the stamp lands (corner and page).
 * System Admin only; saving needs a reason and step-up.
 */
export function SignoffSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSignoffSetting(), set = useSetSignoffSetting();
  const policy = useTrustPolicy();
  const purposes = useKeyPurposes();
  const [draft, setDraft] = useState<{ enabled: boolean; steps: 1 | 2; corner: SignoffCorner; page: SignoffPage } | null>(null);
  const [open, setOpen] = useState(false);
  const savePolicy = useSaveTrustPolicy();
  const grantException = useGrantTrustException();
  const setPurpose = useSetKeyPurposeStatus();
  const saveActivation = useSaveTrustActivation();
  const testActivation = useTestTrustActivation();
  const anchorActivation = useAnchorTrustChain();
  const wipeActivation = useWipeTrustActivation();
  const [policyEnabled, setPolicyEnabled] = useState(true);
  const [allowException, setAllowException] = useState(true);
  const [allowOverride, setAllowOverride] = useState(false);
  const [secondRequired, setSecondRequired] = useState(true);
  const [activationEnabled, setActivationEnabled] = useState<boolean | null>(null);
  const [verifyPublic, setVerifyPublic] = useState<boolean | null>(null);
  const [retentionDays, setRetentionDays] = useState<string | null>(null);
  const [anchorDays, setAnchorDays] = useState<string | null>(null);
  const [channelInApp, setChannelInApp] = useState<boolean | null>(null);
  const [channelEmail, setChannelEmail] = useState<boolean | null>(null);
  const [activationExceptionDays, setActivationExceptionDays] = useState<string | null>(null);
  const [assurance, setAssurance] = useState(1);
  const [requirement, setRequirement] = useState('mandatory');
  const [policyReason, setPolicyReason] = useState('');
  const [secondApprover, setSecondApprover] = useState('');
  const [exceptionDays, setExceptionDays] = useState('7');
  const [exceptionProject, setExceptionProject] = useState('');
  const [exceptionDocRef, setExceptionDocRef] = useState('');
  if (q.isError && q.error instanceof ApiError && q.error.status === 403) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="signoff-loading" />;
  const cur = q.data;
  const pub: SignoffPublic = { enabled: cur.enabled, steps: cur.steps };
  const base = { enabled: cur.enabled, steps: cur.steps, corner: cur.corner, page: cur.page };
  const d = draft ?? base;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(base);
  const act = (policy.data?.activation ?? {}) as Record<string, unknown>;
  const actEnabled = activationEnabled ?? act.enabled === true;
  const actVerifyPublic = verifyPublic ?? act.verify_public === true;
  const actRetention = retentionDays ?? String(act.evidence_retention_days ?? 3650);
  const actAnchor = anchorDays ?? String(act.anchor_period_days ?? 1);
  const actChannels = (act.channels ?? {}) as Record<string, unknown>;
  const actChannelInApp = channelInApp ?? actChannels.in_app !== false;
  const actChannelEmail = channelEmail ?? actChannels.email === true;
  const actExceptionDays = activationExceptionDays ?? String(act.exception_max_days ?? 30);
  return (
    <section className="card space-y-3 p-4" data-testid="page-signoff">
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, reason, ...d }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      <h2 className="font-bold">{t('signoff.settings_title')}</h2>
      <p className="text-sm text-mute">{t('signoff.settings_note')}</p>
      <p className="text-xs text-mute" data-testid="signoff-public-state">{t(pub.enabled ? 'signoff.public_on' : 'signoff.public_off', { steps: pub.steps })}</p>
      <p className="mono text-xs text-mute" data-testid="signoff-version">{t('scopeMatch.version', { version: cur.version })}{dirty && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="signoff-enabled" checked={d.enabled} onChange={(e) => setDraft({ ...d, enabled: e.target.checked })} />{t('signoff.enabled')}</label>
      <label className="flex items-center gap-2 text-sm">{t('signoff.steps')}
        <select className="input w-auto" data-testid="signoff-steps" value={d.steps} onChange={(e) => setDraft({ ...d, steps: Number(e.target.value) as 1 | 2 })}>
          {([1, 2] as const).map((n) => <option key={n} value={n}>{t(`signoff.steps_${n}`)}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">{t('signoff.corner')}
        <select className="input w-auto" data-testid="signoff-corner" value={d.corner} onChange={(e) => setDraft({ ...d, corner: e.target.value as SignoffCorner })}>
          {(['bottom_right', 'bottom_left'] as const).map((c) => <option key={c} value={c}>{t(`signoff.corner_${c}`)}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">{t('signoff.page')}
        <select className="input w-auto" data-testid="signoff-page" value={d.page} onChange={(e) => setDraft({ ...d, page: e.target.value as SignoffPage })}>
          {(['last', 'first'] as const).map((p) => <option key={p} value={p}>{t(`signoff.page_${p}`)}</option>)}
        </select>
      </label>
      <button className="btn btn-accent" data-testid="signoff-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <div className="space-y-2 border-t border-line pt-3" data-testid="signoff-trust-policy">
        <h3 className="text-sm font-bold">{t('signoff.trust_policy')}</h3>
        <p className="text-xs text-mute">{t('signoff.trust_policy_note')}</p>
        {policy.data && (
          <ul className="space-y-1 text-xs">
            {Object.entries(policy.data.policy).map(([k, v]) => (
              <li key={k} className="flex gap-2"><span className="mono">{k}</span><span className="text-mute">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</span></li>
            ))}
          </ul>
        )}
        {policy.data && policy.data.events.length > 0 && (
          <p className="text-xs text-mute">{t('signoff.trust_events')}: {policy.data.events.map((e) => e.event_type).join(', ')}</p>
        )}
        <div className="space-y-2" data-testid="signoff-trust-policy-edit">
          <label className="flex items-center gap-2 text-sm">{t('signoff.trust_assurance')}
            <select className="input w-auto" data-testid="trust-assurance" value={assurance} onChange={(e) => setAssurance(Number(e.target.value))}>
              {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
            </select></label>
          <label className="flex items-center gap-2 text-sm">{t('signoff.trust_requirement')}
            <select className="input w-auto" data-testid="trust-requirement" value={requirement} onChange={(e) => setRequirement(e.target.value)}>
              {['mandatory', 'optional', 'conditional'].map((n) => <option key={n} value={n}>{n}</option>)}
            </select></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="trust-policy-enabled" checked={policyEnabled} onChange={(e) => setPolicyEnabled(e.target.checked)} />{t('signoff.trust_policy_enabled')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="trust-allow-exception" checked={allowException} onChange={(e) => setAllowException(e.target.checked)} />{t('signoff.trust_allow_exception')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="trust-allow-override" checked={allowOverride} onChange={(e) => setAllowOverride(e.target.checked)} />{t('signoff.trust_allow_override')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="trust-second-required" checked={secondRequired} onChange={(e) => setSecondRequired(e.target.checked)} />{t('signoff.trust_second_required')}</label>
          <label className="block text-sm font-semibold">{t('signoff.trust_reason')}
            <input className="input mt-1 w-full font-normal" data-testid="trust-policy-reason" value={policyReason} onChange={(e) => setPolicyReason(e.target.value)} /></label>
          <button type="button" className="btn btn-accent" data-testid="trust-policy-save" disabled={savePolicy.isPending || policyReason.trim().length < 3}
            onClick={() => savePolicy.mutate({ assurance, requirement, enabled: policyEnabled, allow_exception: allowException, allow_override: allowOverride, exception_max_days: Number(exceptionDays || 30), second_approver_required: secondRequired, settings: {}, reason: policyReason.trim() }, { onSuccess: () => toast(t('settings.audited')) })}>
            {t('signoff.trust_policy_save')}</button>
          <label className="block text-sm font-semibold">{t('signoff.trust_second_approver')}
            <input className="input mt-1 w-full font-normal" data-testid="trust-second-approver" value={secondApprover} onChange={(e) => setSecondApprover(e.target.value)} /></label>
          <label className="block text-sm font-semibold">{t('signoff.trust_exception_days')}
            <input className="input mt-1 w-full font-normal" data-testid="trust-exception-days" value={exceptionDays} onChange={(e) => setExceptionDays(e.target.value)} /></label>
          <label className="block text-sm font-semibold"><span className="mono">project_key</span>
            <input className="input mt-1 w-full font-normal" data-testid="trust-exception-project" value={exceptionProject} onChange={(e) => setExceptionProject(e.target.value)} /></label>
          <label className="block text-sm font-semibold"><span className="mono">doc_ref</span>
            <input className="input mt-1 w-full font-normal" data-testid="trust-exception-doc" value={exceptionDocRef} onChange={(e) => setExceptionDocRef(e.target.value)} /></label>
          <button type="button" className="btn" data-testid="trust-exception-grant" disabled={grantException.isPending || !secondApprover.trim() || policyReason.trim().length < 3 || (!exceptionProject.trim() && !exceptionDocRef.trim())}
            onClick={() => grantException.mutate({ kind: 'exception', second_approver_id: secondApprover.trim(), expires_at: new Date(Date.now() + Number(exceptionDays || 7) * 86400000).toISOString(), reason: policyReason.trim(), ...(exceptionDocRef.trim() ? { doc_kind: 'file', doc_ref: exceptionDocRef.trim() } : { scope: { project_key: exceptionProject.trim() } }) }, { onSuccess: () => toast(t('settings.audited')) })}>
            {t('signoff.trust_exception_grant')}</button>
          {policy.data?.exceptions && policy.data.exceptions.length > 0 && (
            <ul className="space-y-1 text-xs" data-testid="trust-exceptions-pending">
              {policy.data.exceptions.map((x) => (
                <li key={String(x.id)} className="flex flex-wrap items-center gap-2">
                  <span className="mono">{String(x.id)}</span><span className="text-mute">{String(x.kind)} · {String(x.status)} · {String(x.reason ?? '')}</span>
                  <button type="button" className="btn px-1 text-xs" data-testid={`trust-exception-approve-${String(x.id)}`}
                    disabled={grantException.isPending || policyReason.trim().length < 3}
                    onClick={() => grantException.mutate({ action: 'approve', exception_id: String(x.id), reason: policyReason.trim() }, { onSuccess: () => toast(t('settings.audited')) })}>
                    {t('approvals.approve')}</button>
                </li>
              ))}
            </ul>
          )}
          {(savePolicy.isError || grantException.isError || setPurpose.isError) && (
            <p className="text-sm text-lateInk" role="alert" data-testid="trust-policy-error">
              {errText((savePolicy.error || grantException.error || setPurpose.error) as ApiError, t)}</p>
          )}
        </div>
        <div className="space-y-2 border-t border-line pt-3" data-testid="trust-activation">
          <h4 className="text-xs font-bold">{t('signoff.trust_activation')}</h4>
          {policy.data?.activation && (
            <p className="mono text-xs text-mute" data-testid="trust-activation-state">{JSON.stringify(policy.data.activation)}</p>
          )}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="trust-activation-enabled" checked={actEnabled} onChange={(e) => setActivationEnabled(e.target.checked)} />{t('signoff.trust_activation_enabled')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="trust-verify-public" checked={actVerifyPublic} onChange={(e) => setVerifyPublic(e.target.checked)} />{t('signoff.trust_verify_public')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="trust-channel-in-app" checked={actChannelInApp} onChange={(e) => setChannelInApp(e.target.checked)} />{t('signoff.trust_channel_in_app')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="trust-channel-email" checked={actChannelEmail} onChange={(e) => setChannelEmail(e.target.checked)} />{t('signoff.trust_channel_email')}</label>
          <label className="block text-sm font-semibold">{t('signoff.trust_retention_days')}
            <input className="input mt-1 w-full font-normal" data-testid="trust-retention-days" value={actRetention} onChange={(e) => setRetentionDays(e.target.value)} /></label>
          <label className="block text-sm font-semibold">{t('signoff.trust_anchor_days')}
            <input className="input mt-1 w-full font-normal" data-testid="trust-anchor-days" value={actAnchor} onChange={(e) => setAnchorDays(e.target.value)} /></label>
          <label className="block text-sm font-semibold">{t('signoff.trust_exception_days')}
            <input className="input mt-1 w-full font-normal" data-testid="trust-activation-exception-days" value={actExceptionDays} onChange={(e) => setActivationExceptionDays(e.target.value)} /></label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-accent" data-testid="trust-activation-save" disabled={saveActivation.isPending || policyReason.trim().length < 3}
              onClick={() => saveActivation.mutate({ reason: policyReason.trim(), ...(typeof act.version === 'number' ? { version: act.version } : {}), enabled: actEnabled, verify_public: actVerifyPublic, evidence_retention_days: Number(actRetention || 3650), anchor_period_days: Number(actAnchor || 1), exception_max_days: Number(actExceptionDays || 30), channels: { in_app: actChannelInApp, email: actChannelEmail } }, { onSuccess: () => toast(t('settings.audited')) })}>
              {t('signoff.trust_activation_save')}</button>
            <button type="button" className="btn" data-testid="trust-activation-test" disabled={testActivation.isPending}
              onClick={() => testActivation.mutate(undefined, { onSuccess: (data) => toast(t((data as { ok?: unknown } | null)?.ok === true ? 'signoff.trust_activation_test_ok' : 'signoff.trust_activation_test_failed')) })}>
              {t('signoff.trust_activation_test')}</button>
            <button type="button" className="btn" data-testid="trust-activation-anchor" disabled={anchorActivation.isPending || policyReason.trim().length < 3}
              onClick={() => anchorActivation.mutate({ reason: policyReason.trim() }, { onSuccess: (data) => toast(t((data as { anchor?: { anchored?: unknown } } | null)?.anchor?.anchored === true ? 'signoff.trust_activation_anchor_ok' : 'signoff.trust_activation_anchor_failed')) })}>
              {t('signoff.trust_activation_anchor')}</button>
            <button type="button" className="btn" data-testid="trust-activation-wipe" disabled={wipeActivation.isPending || policyReason.trim().length < 3}
              onClick={() => wipeActivation.mutate({ reason: policyReason.trim() }, { onSuccess: () => { setActivationEnabled(null); setVerifyPublic(null); setRetentionDays(null); setAnchorDays(null); setChannelInApp(null); setChannelEmail(null); setActivationExceptionDays(null); toast(t('settings.audited')); } })}>
              {t('signoff.trust_activation_wipe')}</button>
          </div>
          {(saveActivation.isError || testActivation.isError || anchorActivation.isError || wipeActivation.isError) && (
            <p className="text-sm text-lateInk" role="alert" data-testid="trust-activation-error">
              {errText((saveActivation.error || testActivation.error || anchorActivation.error || wipeActivation.error) as ApiError, t)}</p>
          )}
        </div>
        {purposes.data && purposes.data.key_purposes.length > 0 && (
          <div data-testid="signoff-key-purposes">
            <h4 className="text-xs font-bold">{t('signoff.key_purposes')}</h4>
            <ul className="space-y-1 text-xs">
              {purposes.data.key_purposes.map((k, i) => (
                <li key={i} className="flex flex-wrap items-center gap-2"><span className="mono">{String(k.purpose ?? '')}</span><span className="text-mute">{String(k.owner_module ?? '')} · {String(k.status ?? '')}</span>
                  <select className="input w-auto" data-testid={`trust-purpose-status-${String(k.purpose ?? '')}`} defaultValue={String(k.status ?? 'active')}
                    onChange={(e) => setPurpose.mutate({ purpose: String(k.purpose ?? ''), status: e.target.value, reason: policyReason.trim() || 'status change from trust settings' }, { onSuccess: () => toast(t('settings.audited')) })}>
                    {['active', 'rotating', 'retired', 'compromised'].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select></li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="signoff-dialog" title={t('signoff.settings_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, reason, ...d }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('signoff.confirm_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
