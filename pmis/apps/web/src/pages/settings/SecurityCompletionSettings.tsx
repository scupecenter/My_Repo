import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useBuildGuard, useMailBounce, useRotateSecret, useSaveBuildGuard,
  useSaveMailBounce, useSecrets, useSetSuppression, type BounceCfg,
} from '@/api/securityCompletion';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

/**
 * Security completion (99985) on the Mail settings screen: the sealed-secret
 * registry (one permission per secret, rotation wired for every store), the
 * signed mail bounce/complaint webhook with its suppression list, and the
 * mobile build-trigger limits with the attempt audit. Values are never
 * shown; a generated bounce signing secret is shown once after rotation.
 */
const AR: Record<string, string> = {
  reason: 'السبب (مطلوب لكل تغيير أدناه)', secrets_title: 'الأسرار المختومة — صلاحية لكل سر',
  secrets_note: 'التدوير يعيد ختم القيمة المخزنة بالمفتاح النشط. السر الذي لا تملك عرضه لا يظهر.',
  has_secret: 'مخزن', no_secret: 'غير مدخل', replace_on_screen: 'يُستبدل من شاشته',
  generate: 'توليد جديد', rotate: 'تدوير', rotated: 'تم التدوير',
  secret_once: 'سر التوقيع — يظهر مرة واحدة، أدخله عند المزود الآن:',
  bounce_title: 'ويبهوك ارتداد/شكوى البريد وقائمة الكبح',
  bounce_note: 'وجّه ويبهوك المزود إلى POST /mail/bounce-webhook مع ترويستي x-mail-timestamp وx-mail-signature. الارتداد الصلب والشكوى يكبحان العنوان قبل الإرسال التالي.',
  enabled: 'مفعّل', provider: 'المزود', save: 'حفظ', saved: 'تم الحفظ',
  suppress_hard_bounce: 'كبح الارتداد الصلب', suppress_complaint: 'كبح الشكوى',
  suppress_dropped: 'كبح المسقط', notify_admins: 'إشعار المشرفين',
  exempt_mandatory: 'استثناء البريد الأمني الإلزامي',
  soft_bounce_threshold: 'حد الارتداد الناعم', soft_window_days: 'نافذة الارتداد الناعم (أيام)',
  suppression_days: 'مدة الكبح (أيام، 0 = دائم)', rate_limit_per_minute: 'حد الويبهوك في الدقيقة',
  manual_address: 'كبح عنوان يدويًا', suppress: 'كبح', release: 'تحرير', released: 'محرر',
  build_title: 'حدود إطلاق بناء الجوال والمحاولات',
  dispatch_per_hour: 'إطلاقات في الساعة', exchange_per_15min: 'تبادلات في 15 دقيقة',
  release_per_hour: 'تسجيلات إصدار في الساعة', token_ttl_minutes: 'عمر التوكن (دقائق)',
};

export function SecurityCompletionSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const secrets = useSecrets();
  const rotate = useRotateSecret();
  const bounce = useMailBounce();
  const saveBounce = useSaveMailBounce();
  const setSuppression = useSetSuppression();
  const guard = useBuildGuard();
  const saveGuard = useSaveBuildGuard();
  const [reason, setReason] = useState('');
  const [once, setOnce] = useState('');
  const [manualAddress, setManualAddress] = useState('');
  const ar = i18n.language.startsWith('ar');
  const tt = (key: string, en: string) => (ar ? AR[key.replace('secc.', '')] ?? en : t(key, { defaultValue: en }));
  const cfg: BounceCfg | undefined = bounce.data?.cfg;
  const [draft, setDraft] = useState<BounceCfg | null>(null);
  const shown = draft ?? cfg;
  const guardCfg = guard.data?.cfg ?? {};
  const [guardDraft, setGuardDraft] = useState<Record<string, number> | null>(null);
  const shownGuard = guardDraft ?? guardCfg;
  const reasonOk = reason.trim().length >= 3;

  return (
    <div className="space-y-4" data-testid="security-completion-settings">
      <label className="block text-sm">{tt('secc.reason', 'Reason (required for every change below)')}
        <input className="input mt-1 w-full" data-testid="secc-reason" value={reason} maxLength={1000}
          onChange={(e) => setReason(e.target.value)} />
      </label>

      <fieldset className="space-y-2 rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{tt('secc.secrets_title', 'Sealed secrets — one permission each')}</legend>
        <p className="text-xs text-mute">{tt('secc.secrets_note', 'Rotation re-seals the stored value under the active key. A secret you may not view is not listed.')}</p>
        {(secrets.data?.items ?? []).map((s) => (
          <div key={s.key} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`secc-secret-${s.key}`}>
            <span className="font-medium">{ar ? s.label_ar : s.label_en}</span>
            <span className="mono text-xs text-mute" dir="ltr">{s.key}</span>
            <span className="text-xs">{s.has_secret ? tt('secc.has_secret', 'stored') : tt('secc.no_secret', 'not entered')}</span>
            <span className="mono text-xs text-mute" dir="ltr">{s.module_key}</span>
            {s.rotation === 'replace' ? (
              <span className="text-xs text-mute">{tt('secc.replace_on_screen', 'Replace on its own screen')}</span>
            ) : (
              <button className="btn" disabled={!s.can_rotate || !reasonOk || rotate.isPending}
                data-testid={`secc-rotate-${s.key}`}
                onClick={() => rotate.mutate({ key: s.key, reason: reason.trim() }, {
                  onSuccess: (r) => { if (r.signing_secret_once) setOnce(r.signing_secret_once); toast(tt('secc.rotated', 'Rotated')); },
                  onError: (err) => toast(errText(err, t)),
                })}>
                {s.rotation === 'generate' ? tt('secc.generate', 'Generate new') : tt('secc.rotate', 'Rotate')}
              </button>
            )}
          </div>
        ))}
        {once && (
          <p className="text-sm" data-testid="secc-signing-secret-once">
            {tt('secc.secret_once', 'Signing secret — shown once, enter it at the provider now:')}{' '}
            <span className="mono" dir="ltr">{once}</span>
          </p>
        )}
      </fieldset>

      {shown && (
        <fieldset className="space-y-2 rounded-md border border-line p-3">
          <legend className="px-1 text-sm font-semibold">{tt('secc.bounce_title', 'Mail bounce / complaint webhook and suppression')}</legend>
          <p className="text-xs text-mute">
            {tt('secc.bounce_note', 'Point the provider webhook at POST /mail/bounce-webhook with headers x-mail-timestamp and x-mail-signature (sha256 HMAC of timestamp.body). Hard bounces and complaints suppress the address before the next send.')}
            {' '}{bounce.data?.has_secret ? tt('secc.has_secret', 'stored') : tt('secc.no_secret', 'not entered')}
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid="secc-bounce-enabled" checked={shown.enabled}
              onChange={(e) => setDraft({ ...shown, enabled: e.target.checked })} />
            {tt('secc.enabled', 'Enabled')}
          </label>
          <label className="block text-sm">{tt('secc.provider', 'Provider')}
            <select className="input mt-1 w-full" dir="ltr" data-testid="secc-bounce-provider" value={shown.provider}
              onChange={(e) => setDraft({ ...shown, provider: e.target.value })}>
              {['generic', 'resend', 'sendgrid', 'mailgun', 'ses'].map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          {(['suppress_hard_bounce', 'suppress_complaint', 'suppress_dropped', 'notify_admins', 'exempt_mandatory'] as const).map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid={`secc-bounce-${k}`} checked={shown[k]}
                onChange={(e) => setDraft({ ...shown, [k]: e.target.checked })} />
              {tt(`secc.${k}`, k)}
            </label>
          ))}
          {(['soft_bounce_threshold', 'soft_window_days', 'suppression_days', 'rate_limit_per_minute'] as const).map((k) => (
            <label key={k} className="block text-sm">{tt(`secc.${k}`, k)}
              <input className="input mt-1 w-full" dir="ltr" inputMode="numeric" data-testid={`secc-bounce-${k}`}
                value={String(shown[k])}
                onChange={(e) => setDraft({ ...shown, [k]: Number(e.target.value) || 0 })} />
            </label>
          ))}
          <button className="btn" data-testid="secc-bounce-save" disabled={!reasonOk || saveBounce.isPending}
            onClick={() => saveBounce.mutate({ ...shown, reason: reason.trim() }, {
              onSuccess: () => toast(tt('secc.saved', 'Saved')),
              onError: (err) => toast(errText(err, t)),
            })}>
            {tt('secc.save', 'Save')}
          </button>
          <div className="flex flex-wrap items-end gap-2">
            <label className="block text-sm">{tt('secc.manual_address', 'Suppress an address manually')}
              <input className="input mt-1 w-full" dir="ltr" type="email" data-testid="secc-manual-address"
                value={manualAddress} onChange={(e) => setManualAddress(e.target.value)} />
            </label>
            <button className="btn" data-testid="secc-manual-add" disabled={!reasonOk || !manualAddress.includes('@')}
              onClick={() => setSuppression.mutate({ address: manualAddress.trim(), active: true, reason: reason.trim() }, {
                onSuccess: () => { setManualAddress(''); toast(tt('secc.saved', 'Saved')); },
                onError: (err) => toast(errText(err, t)),
              })}>
              {tt('secc.suppress', 'Suppress')}
            </button>
          </div>
          {(bounce.data?.items ?? []).map((s) => (
            <div key={s.address} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`secc-suppression-${s.address}`}>
              <span className="mono" dir="ltr">{s.address}</span>
              <span className="text-xs">{s.reason} · {s.provider} · ×{s.hits}</span>
              <span className="text-xs text-mute">{new Date(s.last_at).toLocaleString(i18n.language)}</span>
              {s.active ? (
                <button className="btn" disabled={!reasonOk}
                  onClick={() => setSuppression.mutate({ address: s.address, active: false, reason: reason.trim() }, {
                    onError: (err) => toast(errText(err, t)),
                  })}>
                  {tt('secc.release', 'Release')}
                </button>
              ) : <span className="text-xs text-mute">{tt('secc.released', 'released')}</span>}
            </div>
          ))}
        </fieldset>
      )}

      <fieldset className="space-y-2 rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{tt('secc.build_title', 'Mobile build trigger limits and attempts')}</legend>
        {(['dispatch_per_hour', 'exchange_per_15min', 'release_per_hour', 'token_ttl_minutes'] as const).map((k) => (
          <label key={k} className="block text-sm">{tt(`secc.${k}`, k)}
            <input className="input mt-1 w-full" dir="ltr" inputMode="numeric" data-testid={`secc-guard-${k}`}
              value={String(shownGuard[k] ?? '')}
              onChange={(e) => setGuardDraft({ ...shownGuard, [k]: Number(e.target.value) || 0 })} />
          </label>
        ))}
        <button className="btn" data-testid="secc-guard-save" disabled={!reasonOk || saveGuard.isPending}
          onClick={() => saveGuard.mutate({ ...shownGuard, reason: reason.trim() }, {
            onSuccess: () => toast(tt('secc.saved', 'Saved')),
            onError: (err) => toast(errText(err, t)),
          })}>
          {tt('secc.save', 'Save')}
        </button>
        {(guard.data?.items ?? []).slice(0, 20).map((a, i) => (
          <div key={i} className="flex flex-wrap gap-2 text-xs" data-testid="secc-build-attempt">
            <span>{new Date(a.created_at).toLocaleString(i18n.language)}</span>
            <span className="mono" dir="ltr">{a.door}</span>
            <span>{a.platform ?? ''}</span>
            <span>{a.outcome}</span>
            <span className="text-mute">{a.reason_code}</span>
          </div>
        ))}
      </fieldset>
    </div>
  );
}
